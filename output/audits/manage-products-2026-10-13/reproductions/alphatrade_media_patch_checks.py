import asyncio,io,importlib.util,sys
from pathlib import Path
from unittest.mock import patch
from PIL import Image
from starlette.datastructures import UploadFile,Headers
from app.main import app
from tests.conftest import FakeSession,make_user
from app.platform.storage import image_processing
from fastapi import HTTPException
root=Path('/tmp/alphatrade-media-candidate')
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,root/path); mod=importlib.util.module_from_spec(spec);sys.modules[name]=mod;spec.loader.exec_module(mod);return mod
uploads=load('audit_upload_router','backend/app/modules/catalog/uploads_router.py')
processing=load('audit_processing','backend/app/platform/storage/image_processing.py')
async def main():
    stored=[]
    class S3:
        def put_object(self,**kwargs): stored.append(kwargs['Key'])
    class FailingCommit(FakeSession):
        async def commit(self): raise RuntimeError('forced before upload')
    img=io.BytesIO();Image.new('RGB',(256,256),'white').save(img,format='PNG')
    file=UploadFile(file=io.BytesIO(img.getvalue()),filename='probe.png',headers=Headers({'content-type':'image/png'}))
    with patch.object(uploads,'_get_s3_client',lambda:S3()):
        try: await uploads._stage_image(file,make_user(role='admin'),FailingCommit([]))
        except RuntimeError: pass
    print({'test':'patched_registration_commit_failure','stored_objects':len(stored)})
    async def forbidden_client(*args,**kwargs): raise AssertionError('no external HTTP client should be created')
    with patch.object(processing.settings,'environment','production'):
        try: await processing.fetch_image_source('https://audit-rebind.invalid/a.png',client_name='audit',client_getter=forbidden_client)
        except processing.ImageEnhancementError as e: print({'test':'patched_external_fetch_denied','error':str(e)})
    async def read(*args,**kwargs): return img.getvalue(),'image/png'
    async def inline_cpu(func,*args): return func(*args)
    with patch.object(processing.settings,'environment','production'),patch.object(processing,'read_storage_object',read),patch.object(processing,'run_cpu_bound',inline_cpu):
        data,mime=await processing.fetch_image_source(processing.settings.rustfs_public_url.rstrip('/')+'/products/probe.png',client_name='audit',client_getter=forbidden_client)
        print({'test':'patched_storage_image_supported','mime':mime,'bytes':len(data)})
asyncio.run(main())
