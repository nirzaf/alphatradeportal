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

SCHEMA='alphatrade_audit_'+str(os.getpid())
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

async def main():
    async with rootengine.begin() as c:await c.execute(text('CREATE SCHEMA '+SCHEMA))
    try:
        async with engine.begin() as c:await c.run_sync(Base.metadata.create_all)
        pid,version=await seed('LOCK')
        for expected in ['omitted','null']:
            async with Sessions() as db:
                kw={} if expected=='omitted' else {'expected_updated_at':None}
                result=await r.patch_product(pid,r.ProductPatch(name='Stale '+expected,**kw),request,db,admin);await db.commit()
                out('patch_version_'+expected,status='accepted',name=result['product']['name'])
        async with Sessions() as db:
            try:await r.patch_product(pid,r.ProductPatch(name='Explicit stale',expected_updated_at=version),request,db,admin)
            except HTTPException as e:out('patch_explicit_stale',status=e.status_code,detail=e.detail)
        async with Sessions() as db:
            try:await r.patch_product(pid,r.ProductPatch(name=None),request,db,admin)
            except IntegrityError as e:out('patch_null_required',error=type(e).__name__,constraint=getattr(e.orig,'constraint_name',None))
        pid,version=await seed('IMAGES',images=['https://cdn.test/a.jpg','https://cdn.test/b.jpg'])
        async with Sessions() as db:
            result=await r.patch_product(pid,r.ProductPatch(expected_updated_at=version,image_urls=['https://cdn.test/a.jpg','https://cdn.test/c.jpg']),request,db,admin);await db.commit()
            out('image_only_patch_version',same_version=(result['product']['updatedAt']==version),images=result['product']['images'])
        async with Sessions() as db:
            result=await r.patch_product(pid,r.ProductPatch(expected_updated_at=version,image_urls=['https://cdn.test/a.jpg','https://cdn.test/d.jpg']),request,db,admin);await db.commit()
            out('stale_image_only_patch',status='accepted',images=result['product']['images'])
        pid,_=await seed('BULK-EXIST')
        async with Sessions() as db:
            result=await r.bulk_upsert(r.BulkProductsRequest(products=[body('BULK-EXIST'),body('BULK-NEW')]),request,db,admin);await db.commit()
        async with Sessions() as db:
            rows=(await db.execute(select(Product).where(Product.sku.in_(['BULK-EXIST','BULK-NEW'])))).scalars().all()
            out('bulk_descriptions',descriptions={p.sku:p.description for p in rows})
        async with Sessions() as db:
            await legacy.upsert_product(LegacyCreate(sku='LEGACY',name='Legacy',description='NEW Description',category='TestCat',price=10),db,admin);await db.commit()
        async with Sessions() as db:
            p=(await db.execute(select(Product).where(Product.sku=='LEGACY'))).scalar_one()
            out('legacy_description',description=p.description)
        await seed('ABC');await seed('abc')
        out('sku_case_variants',status='both accepted',interpretation='case policy unspecified; informational only')

        entered1,entered2=asyncio.Event(),asyncio.Event()
        async def competing_bulk(entered,release):
            async with BarrierProductCheckSession(bind=engine,expire_on_commit=False) as db:
                db.entered,db.release=entered,release
                try:
                    result=await r.bulk_upsert(r.BulkProductsRequest(products=[body('RACE-SKU')]),request,db,admin);await db.commit()
                    return result
                except IntegrityError as e:return {'error':type(e).__name__,'sqlstate':getattr(e.orig,'sqlstate',None)}
        outcome=await asyncio.gather(competing_bulk(entered1,entered2),competing_bulk(entered2,entered1))
        out('bulk_identical_new_sku_race',outcome=outcome)
        async def deactivate():
            async with Sessions() as db:
                cat=(await db.execute(select(ProductCategory).where(ProductCategory.name=='RaceDeactivate'))).scalar_one()
                await r.patch_category(cat.id,r.CategoryPatch(active=False),db,admin);await db.commit()
        async with Sessions() as db:db.add(ProductCategory(name='RaceDeactivate',sort_order=1,active=True));await db.commit()
        async with AfterCategorySession(bind=engine,expire_on_commit=False) as db:
            db.mutation=deactivate
            await r.bulk_upsert(r.BulkProductsRequest(products=[body('RACE-DEACT',cat='RaceDeactivate')]),request,db,admin);await db.commit()
        async with Sessions() as db:
            row=(await db.execute(text("SELECT p.active AS product_active,c.active AS category_active FROM products p JOIN product_categories c ON p.category=c.name WHERE p.sku='RACE-DEACT'"))).mappings().one()
            out('bulk_category_deactivate_race',**dict(row))
        async def rename():
            async with Sessions() as db:
                cat=(await db.execute(select(ProductCategory).where(ProductCategory.name=='RaceRename'))).scalar_one()
                await r.patch_category(cat.id,r.CategoryPatch(name='Renamed'),db,admin);await db.commit()
        async with Sessions() as db:db.add(ProductCategory(name='RaceRename',sort_order=1,active=True));await db.commit()
        async with AfterCategorySession(bind=engine,expire_on_commit=False) as db:
            db.mutation=rename
            await r.bulk_upsert(r.BulkProductsRequest(products=[body('RACE-RENAME',cat='RaceRename')]),request,db,admin);await db.commit()
        async with Sessions() as db:
            row=(await db.execute(text("SELECT p.category,EXISTS(SELECT 1 FROM product_categories c WHERE c.name=p.category) AS has_category FROM products p WHERE sku='RACE-RENAME'"))).mappings().one()
            out('bulk_category_rename_race',**dict(row))

        entered1,entered2=asyncio.Event(),asyncio.Event()
        async def create_case(name,entered,release):
            async with BarrierCategoryCheckSession(bind=engine,expire_on_commit=False) as db:
                db.entered,db.release=entered,release
                result=await r.create_category(r.CategoryCreate(name=name),db,admin)
                await db.commit()
                return result['category']['name']
        names=await asyncio.gather(create_case('CaseRace',entered1,entered2),create_case('caserace',entered2,entered1))
        async with Sessions() as db:
            try:await r.require_active_category(db,'CaseRace')
            except Exception as e:out('category_case_uniqueness_race',created=names,lookup_error=type(e).__name__)
        pid,_=await seed('DEADLOCK',category='DeadlockCat',active=False)
        async with Sessions() as db:catid=(await db.execute(select(ProductCategory.id).where(ProductCategory.name=='DeadlockCat'))).scalar_one()
        product_locked,category_locked=asyncio.Event(),asyncio.Event()
        async def restore():
            async with ProductLockBarrierSession(bind=engine,expire_on_commit=False) as db:
                db.product_locked,db.category_locked=product_locked,category_locked
                try:
                    await r.update_product_status(pid,r.ProductStatusUpdate(active=True),request,db,admin);await db.commit()
                    return 'restore succeeded'
                except DBAPIError as e:return 'restore '+str(getattr(e.orig,'sqlstate',None))
        async def rename_locked():
            async with CategoryLockSignalSession(bind=engine,expire_on_commit=False) as db:
                db.product_locked,db.category_locked=product_locked,category_locked
                try:
                    await r.patch_category(catid,r.CategoryPatch(name='DeadlockRenamed'),db,admin);await db.commit()
                    return 'rename succeeded'
                except DBAPIError as e:return 'rename '+str(getattr(e.orig,'sqlstate',None))
        outcome=await asyncio.gather(restore(),rename_locked())
        out('restore_category_rename_lock_inversion',outcome=outcome)
        pid,_=await seed('PUTSTOCK',category='PutStock',stock=10,reserved=0)
        original_get=r._get_product_or_404
        async def get_then_reserve(db,product_id,**kw):
            p=await original_get(db,product_id,**kw)
            async with Sessions() as other:
                await other.execute(text('UPDATE products SET reserved_stock=8 WHERE id=:id'),{'id':pid});await other.commit()
            return p
        r._get_product_or_404=get_then_reserve
        async with Sessions() as db:
            try:
                await r.replace_product(pid,r.ProductCreate(sku='PUTSTOCK',name='New',category='PutStock',price=10,stock=5),request,db,admin);await db.commit()
            except IntegrityError as e:out('put_reservation_race',error=type(e).__name__,db_invariant='check blocks invalid write; route returns unhandled failure')
        r._get_product_or_404=original_get
    finally:
        await engine.dispose()
        async with rootengine.begin() as c:await c.execute(text('DROP SCHEMA '+SCHEMA+' CASCADE'))
        await rootengine.dispose()
        out('scratch_cleanup',schema_dropped=True)

asyncio.run(main())
