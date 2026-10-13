import asyncio, uuid
from datetime import datetime,timedelta,timezone
from unittest.mock import patch
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker
from app.main import app
import importlib.util,sys
spec=importlib.util.spec_from_file_location("audit_upload_lifecycle","/tmp/alphatrade-media-candidate/backend/app/modules/catalog/uploads.py")
uploads=importlib.util.module_from_spec(spec);sys.modules[spec.name]=uploads;spec.loader.exec_module(uploads)
from app.modules.catalog.models import Product

async def main():
    schema='audit_media_'+uuid.uuid4().hex[:12]
    url='postgresql+asyncpg://alphatrade_test:local-test-database-password@127.0.0.1:55432/alphatrade_test'
    owner=create_async_engine(url)
    async with owner.begin() as conn:
        await conn.execute(text('CREATE SCHEMA '+schema))
        await conn.execute(text('''CREATE TABLE '''+schema+'''.staged_product_uploads (
        id varchar(36) PRIMARY KEY, actor_user_id bigint NOT NULL, product_id bigint,
        object_key varchar(255) NOT NULL, public_url text NOT NULL, mime_type varchar(80) NOT NULL,
        detected_format varchar(20) NOT NULL, size_bytes integer NOT NULL, status varchar(20) NOT NULL,
        created_at timestamptz DEFAULT now(), expires_at timestamptz NOT NULL, claimed_at timestamptz)'''))
        await conn.execute(text('INSERT INTO '+schema+'''.staged_product_uploads
        (id,actor_user_id,object_key,public_url,mime_type,detected_format,size_bytes,status,expires_at)
        VALUES ('probe',1,'products/staged/1/probe.png','https://cdn.example/probe.png','image/png','png',100,'pending',now()+interval '1 hour')'''))
    engine=create_async_engine(url,connect_args={'server_settings':{'search_path':schema}})
    sessions=async_sessionmaker(engine,expire_on_commit=False)
    started,resume=asyncio.Event(),asyncio.Event()
    storage={'exists':True}
    async def fake_delete(key):
        started.set(); await resume.wait(); storage['exists']=False; return True
    try:
        async with sessions() as release_session,sessions() as claim_session:
            with patch.object(uploads,'delete_object',fake_delete):
                task=asyncio.create_task(uploads.release_pending_uploads(release_session,1,['probe']))
                await started.wait()
                claim_task=asyncio.create_task(uploads.claim_uploads(claim_session,actor_user_id=1,product=Product(id=91),upload_ids=['probe']))
                await asyncio.sleep(0.1)
                claim_was_blocked=not claim_task.done()
                resume.set(); released=await task; await release_session.commit()
                try:
                    await asyncio.wait_for(claim_task,timeout=2)
                    claim_status=200
                except Exception as error:
                    claim_status=getattr(error,'status_code',type(error).__name__)
                await claim_session.rollback()
                print({'test':'patched_postgres_release_claim_serialized','claim_was_blocked':claim_was_blocked,'claim_status':claim_status,'released':released})
    finally:
        await engine.dispose()
        async with owner.begin() as conn: await conn.execute(text('DROP SCHEMA '+schema+' CASCADE'))
        await owner.dispose()
asyncio.run(main())
