import asyncio, uuid
from datetime import datetime,timedelta,timezone
from unittest.mock import patch
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker
from app.main import app
from app.modules.catalog import uploads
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
                urls=await asyncio.wait_for(uploads.claim_uploads(claim_session,actor_user_id=1,product=Product(id=91),upload_ids=['probe']),timeout=2)
                await claim_session.commit()
                async with sessions() as verify:
                    state=(await verify.execute(text("SELECT status FROM staged_product_uploads WHERE id='probe'"))).scalar_one()
                resume.set(); released=await task; await release_session.commit()
                async with sessions() as verify:
                    remaining=(await verify.execute(text('SELECT count(*) FROM staged_product_uploads'))).scalar_one()
                print({'test':'real_postgres_release_claim_race','claim_committed_status':state,'attached_url_count':len(urls),'released':released,'object_exists':storage['exists'],'remaining_staged_rows':remaining})
    finally:
        await engine.dispose()
        async with owner.begin() as conn: await conn.execute(text('DROP SCHEMA '+schema+' CASCADE'))
        await owner.dispose()
asyncio.run(main())
