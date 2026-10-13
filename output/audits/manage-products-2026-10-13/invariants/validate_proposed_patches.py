import os, asyncio, json, logging
os.environ['ENVIRONMENT']='test'
os.environ['DATABASE_URL']='postgresql+asyncpg://qts@127.0.0.1:5433/postgres'
os.environ['LOG_LEVEL']='CRITICAL'
from sqlalchemy import text,select
from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker,AsyncSession
from sqlalchemy.exc import IntegrityError,DBAPIError
from fastapi import HTTPException
from app.main import app
from app.platform.database.database import Base
from app.modules.catalog import products_router as r,router as legacy
from app.modules.catalog.models import Product,ProductCategory
from app.modules.catalog.schemas import ProductCreate as LegacyCreate
from starlette.requests import Request
from types import SimpleNamespace

SCHEMA='alphatrade_patch_audit_'+str(os.getpid())
URL=os.environ['DATABASE_URL']
rootengine=create_async_engine(URL)
engine=create_async_engine(URL,connect_args={'server_settings':{'search_path':SCHEMA,'deadlock_timeout':'100ms','statement_timeout':'10000ms'}})
Sessions=async_sessionmaker(engine,expire_on_commit=False)
admin=SimpleNamespace(id=1)
request=Request({'type':'http','method':'POST','path':'/','headers':[]})
async def noop(*a,**k):pass
r.record_audit_event=noop
r.log_event=lambda **k:None
async def enhancement_empty(*a,**k):return []
legacy.enhancement_status=enhancement_empty
from pathlib import Path
candidate = Path('/tmp/alphatrade-audit-candidate/backend/app/modules/catalog')
exec(compile((candidate/'products_router.py').read_text(),str(candidate/'products_router.py'),'exec'),r.__dict__)
exec(compile((candidate/'router.py').read_text(),str(candidate/'router.py'),'exec'),legacy.__dict__)
r.record_audit_event=noop
r.log_event=lambda **k:None
legacy.enhancement_status=enhancement_empty
results=[]
def out(scenario,**kw):results.append({'scenario':scenario,**kw});print(json.dumps(results[-1],default=str),flush=True)

async def seed(sku,category='TestCat',stock=10,reserved=0,active=True,images=None):
    async with Sessions() as db:
        cat=(await db.execute(select(ProductCategory).where(ProductCategory.name==category))).scalar_one_or_none()
        if not cat:db.add(ProductCategory(name=category,sort_order=1,active=True))
        p=Product(sku=sku,name='Original',description='Original description',category=category,pack='case',price=10,stock=stock,reserved_stock=reserved,active=active)
        db.add(p);await db.flush()
        if images:await r.sync_product_images(db,p,images)
        await db.flush();await db.refresh(p,attribute_names=["updated_at"]);await db.commit();return p.id,p.updated_at

def body(sku,cat='TestCat',**kw):
    return r.ProductCreate(sku=sku,name='Replacement',description='NEW Description',category=cat,price=10,stock=10,**kw)

class AfterCategorySession(AsyncSession):
    mutation=None
    triggered=False
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        sql=str(statement)
        if not self.triggered and sql.startswith('SELECT product_categories.'):
            self.triggered=True
            await self.mutation()
        return result

class BarrierCategoryCheckSession(AsyncSession):
    entered=None
    release=None
    triggered=False
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        if not self.triggered and str(statement).startswith('SELECT product_categories.'):
            self.triggered=True
            self.entered.set()
            await self.release.wait()
        return result

class ProductLockBarrierSession(AsyncSession):
    product_locked=None
    category_locked=None
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        if str(statement).startswith('SELECT products.') and getattr(statement,'_for_update_arg',None) is not None:
            self.product_locked.set()
            await self.category_locked.wait()
        return result

class CategoryLockSignalSession(AsyncSession):
    product_locked=None
    category_locked=None
    async def execute(self,statement,*a,**kw):
        if str(statement).startswith('SELECT product_categories.') and getattr(statement,'_for_update_arg',None) is not None:
            await self.product_locked.wait()
        result=await super().execute(statement,*a,**kw)
        if str(statement).startswith('SELECT product_categories.') and getattr(statement,'_for_update_arg',None) is not None:
            self.category_locked.set()
        return result

class BarrierProductCheckSession(AsyncSession):
    entered=None
    release=None
    triggered=False
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        if not self.triggered and str(statement).startswith('SELECT products.') and 'products.sku' in str(statement).split('WHERE')[-1]:
            self.triggered=True
            self.entered.set()
            await self.release.wait()
        return result


class LaunchCategoryMutationSession(AsyncSession):
    triggered=False
    pending=None
    mutation=None
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        if not self.triggered and str(statement).startswith('SELECT product_categories.'):
            self.triggered=True
            self.pending=asyncio.create_task(self.mutation())
            await asyncio.sleep(0.01)
        return result

class HoldRestoreCategorySession(AsyncSession):
    category_locked=None
    rename_attempted=None
    async def execute(self,statement,*a,**kw):
        result=await super().execute(statement,*a,**kw)
        if str(statement).startswith('SELECT product_categories.') and getattr(statement,'_for_update_arg',None) is not None:
            self.category_locked.set()
            await self.rename_attempted.wait()
        return result

class SignalRenameAttemptSession(AsyncSession):
    category_locked=None
    rename_attempted=None
    async def execute(self,statement,*a,**kw):
        if str(statement).startswith('SELECT product_categories.') and getattr(statement,'_for_update_arg',None) is not None:
            await self.category_locked.wait()
            self.rename_attempted.set()
        return await super().execute(statement,*a,**kw)

async def main():
    async with rootengine.begin() as c:await c.execute(text('CREATE SCHEMA '+SCHEMA))
    try:
        async with engine.begin() as c:
            await c.run_sync(Base.metadata.create_all)
            await c.execute(text('CREATE UNIQUE INDEX uq_product_categories_name_lower ON product_categories(lower(name))'))
        pid,version=await seed('IMAGES',images=['https://cdn.test/a.jpg','https://cdn.test/b.jpg'])
        async with Sessions() as db:
            result=await r.patch_product(pid,r.ProductPatch(expected_updated_at=version,image_urls=['https://cdn.test/a.jpg','https://cdn.test/c.jpg']),request,db,admin);await db.commit()
            assert result['product']['updatedAt'] != version
        async with Sessions() as db:
            try:await r.patch_product(pid,r.ProductPatch(expected_updated_at=version,image_urls=['https://cdn.test/a.jpg','https://cdn.test/d.jpg']),request,db,admin)
            except HTTPException as e:assert e.status_code==409
            else:raise AssertionError('stale gallery accepted')
        out('fixed_image_gallery_version',result='PASS')
        for field in ['name','description','category','pack','price','stock','minimum_order','order_increment','featured_rank','show_stock_to_buyers']:
            try:r.ProductPatch(**{field:None})
            except Exception as e:assert type(e).__name__=='ValidationError'
            else:raise AssertionError('null accepted '+field)
        for field in ['name','active','sort_order']:
            try:r.CategoryPatch(**{field:None})
            except Exception as e:assert type(e).__name__=='ValidationError'
            else:raise AssertionError('category null accepted '+field)
        assert r.ProductPatch().model_fields_set==set()
        assert r.ProductPatch(old_price=None).model_fields_set=={'old_price'}
        out('fixed_required_nulls',result='PASS',product_fields=10,category_fields=3)
        pid,_=await seed('BULK-EXIST')
        async with Sessions() as db:
            await r.bulk_upsert(r.BulkProductsRequest(products=[body('BULK-EXIST'),body('BULK-NEW')]),request,db,admin);await db.commit()
        async with Sessions() as db:
            rows=(await db.execute(select(Product).where(Product.sku.in_(['BULK-EXIST','BULK-NEW'])))).scalars().all()
            assert all(p.description=='NEW Description' for p in rows)
        async with Sessions() as db:
            await legacy.upsert_product(LegacyCreate(sku='LEGACY',name='Legacy',description='NEW Description',category='TestCat',price=10),db,admin);await db.commit()
        async with Sessions() as db:
            p=(await db.execute(select(Product).where(Product.sku=='LEGACY'))).scalar_one()
            assert p.description=='NEW Description'
        out('fixed_description_parity',result='PASS')
        entered1,entered2=asyncio.Event(),asyncio.Event()
        async def create_case(name,entered,release):
            async with BarrierCategoryCheckSession(bind=engine,expire_on_commit=False) as db:
                db.entered,db.release=entered,release
                try:
                    await r.create_category(r.CategoryCreate(name=name),db,admin);await db.commit();return 201
                except HTTPException as e:return e.status_code
        codes=await asyncio.gather(create_case('CaseRace',entered1,entered2),create_case('caserace',entered2,entered1))
        assert sorted(codes)==[201,409],codes
        async with Sessions() as db:await r.require_active_category(db,'CaseRace')
        out('fixed_category_uniqueness',result='PASS',statuses=codes)

        for action in ['deactivate','rename']:
            category='BulkLock'+action
            async with Sessions() as db:db.add(ProductCategory(name=category,sort_order=1,active=True));await db.commit()
            async def mutate_category():
                async with Sessions() as db:
                    cat=(await db.execute(select(ProductCategory).where(ProductCategory.name==category))).scalar_one()
                    try:
                        update=r.CategoryPatch(active=False) if action=='deactivate' else r.CategoryPatch(name=category+'Renamed')
                        await r.patch_category(cat.id,update,db,admin);await db.commit();return 200
                    except HTTPException as e:return e.status_code
            async with LaunchCategoryMutationSession(bind=engine,expire_on_commit=False) as db:
                db.mutation=mutate_category
                await r.bulk_upsert(r.BulkProductsRequest(products=[body('LOCK-'+action,cat=category)]),request,db,admin);await db.commit()
                status=await db.pending
            assert status==(409 if action=='deactivate' else 200)
            async with Sessions() as db:
                row=(await db.execute(text('SELECT c.active FROM products p JOIN product_categories c ON p.category=c.name WHERE p.sku=:sku'),{'sku':'LOCK-'+action})).one()
                assert row.active is True
        out('fixed_bulk_category_races',result='PASS',scenarios=2)
        pid,_=await seed('RESTORE',category='RestoreLock',active=False)
        async with Sessions() as db:catid=(await db.execute(select(ProductCategory.id).where(ProductCategory.name=='RestoreLock'))).scalar_one()
        category_locked,rename_attempted=asyncio.Event(),asyncio.Event()
        async def restore():
            async with HoldRestoreCategorySession(bind=engine,expire_on_commit=False) as db:
                db.category_locked,db.rename_attempted=category_locked,rename_attempted
                await r.update_product_status(pid,r.ProductStatusUpdate(active=True),request,db,admin);await db.commit();return 200
        async def rename_restore():
            async with SignalRenameAttemptSession(bind=engine,expire_on_commit=False) as db:
                db.category_locked,db.rename_attempted=category_locked,rename_attempted
                await r.patch_category(catid,r.CategoryPatch(name='RestoreRenamed'),db,admin);await db.commit();return 200
        assert await asyncio.gather(restore(),rename_restore())==[200,200]
        out('fixed_restore_rename_concurrency',result='PASS')
        pid,_=await seed('PUTSTOCK',category='PutStock',stock=10,reserved=0)
        original_get=r._get_product_or_404
        async def get_then_reserve(db,product_id,**kw):
            p=await original_get(db,product_id,**kw)
            if not kw.get('for_update'):
                async with Sessions() as other:
                    await other.execute(text('UPDATE products SET reserved_stock=8 WHERE id=:id'),{'id':pid});await other.commit()
            return p
        r._get_product_or_404=get_then_reserve
        async with Sessions() as db:
            try:await r.replace_product(pid,r.ProductCreate(sku='PUTSTOCK',name='New',category='PutStock',price=10,stock=5),request,db,admin)
            except HTTPException as e:assert e.status_code==409 and e.detail['code']=='STOCK_BELOW_RESERVED'
            else:raise AssertionError('stale stock accepted')
        r._get_product_or_404=original_get
        out('fixed_put_stock_refresh',result='PASS')
    finally:
        await engine.dispose()
        async with rootengine.begin() as c:await c.execute(text('DROP SCHEMA '+SCHEMA+' CASCADE'))
        await rootengine.dispose()
        out('scratch_cleanup',schema_dropped=True)

asyncio.run(main())
