import asyncio,uuid
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine,async_sessionmaker
from unittest.mock import patch
from app.main import app
from app.modules.catalog import image_variants
from app.platform.storage.models import DerivedAssetCleanupJob

async def main():
    schema='audit_reserved_'+uuid.uuid4().hex[:12]
    url='postgresql+asyncpg://alphatrade_test:local-test-database-password@127.0.0.1:55432/alphatrade_test'
    owner=create_async_engine(url)
    async with owner.begin() as conn: await conn.execute(text('CREATE SCHEMA '+schema))
    engine=create_async_engine(url,connect_args={'server_settings':{'search_path':schema}})
    sessions=async_sessionmaker(engine,expire_on_commit=False)
    try:
        async with engine.begin() as conn:
            await conn.run_sync(DerivedAssetCleanupJob.__table__.create)
            await conn.execute(text("INSERT INTO derived_asset_cleanup_jobs (object_key,status,attempts,available_at,created_at) VALUES ('products/optimized/crash-probe.webp','reserved',0,now()-interval '2 days',now()-interval '2 days')"))
        with patch.object(image_variants,'async_session',sessions):
            cleaned=await image_variants.cleanup_variant_batch()
        async with sessions() as session:
            state=(await session.execute(text('SELECT status FROM derived_asset_cleanup_jobs'))).scalar_one()
        print({'test':'two_day_old_reservation','cleaned':cleaned,'remaining_status':state})
    finally:
        await engine.dispose()
        async with owner.begin() as conn: await conn.execute(text('DROP SCHEMA '+schema+' CASCADE'))
        await owner.dispose()
asyncio.run(main())
