import asyncio, io, socket, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch
import httpx
from PIL import Image
from starlette.datastructures import Headers, UploadFile
from app.modules.catalog import uploads as lifecycle
from app.modules.catalog import uploads_router as upload_router
from app.modules.catalog.models import Product, StagedProductUpload
from app.platform.storage import image_processing
from tests.conftest import FakeResult, FakeSession, make_user

async def release_claim_overlap():
    pending = StagedProductUpload(id='probe', actor_user_id=1, object_key='products/staged/1/probe.png', public_url='https://cdn.example/probe.png', mime_type='image/png', detected_format='png', size_bytes=100, status='pending', expires_at=datetime.now(timezone.utc)+timedelta(hours=1))
    delete_started, resume_delete = asyncio.Event(), asyncio.Event()
    object_exists = True
    async def delayed_delete(key):
        nonlocal object_exists
        delete_started.set()
        await resume_delete.wait()
        object_exists = False
        return True
    release_session = FakeSession([FakeResult(rows=[pending])])
    claim_session = FakeSession([FakeResult(rows=[pending])])
    product = Product(id=91, sku='probe', name='probe', category='probe', price=1, stock=1)
    with patch.object(lifecycle, 'delete_object', delayed_delete):
        release_task = asyncio.create_task(lifecycle.release_pending_uploads(release_session, 1, ['probe']))
        await delete_started.wait()
        urls = await lifecycle.claim_uploads(claim_session, actor_user_id=1, product=product, upload_ids=['probe'])
        await claim_session.commit()
        resume_delete.set()
        await release_task
    print({'test':'release_claim_overlap','claimed_url_count':len(urls),'object_exists_after_claim':object_exists,'release_query_has_row_lock':release_session.statements[0]._for_update_arg is not None})

async def single_commit_failure():
    stored, deleted = [], []
    class S3:
        def put_object(self, **kwargs): stored.append(kwargs['Key'])
    class FailingCommitSession(FakeSession):
        async def commit(self): raise RuntimeError('forced commit failure')
        async def rollback(self): self.added.clear()
    async def delete(key): deleted.append(key); return True
    content=io.BytesIO(); Image.new('RGB',(256,256),'white').save(content,format='PNG')
    file=UploadFile(file=io.BytesIO(content.getvalue()),filename='probe.png',headers=Headers({'content-type':'image/png'}))
    session=FailingCommitSession([])
    with patch.object(upload_router,'_get_s3_client',lambda:S3()), patch.object(upload_router,'delete_object',delete):
        try: await upload_router.upload_product_image(file,SimpleNamespace(headers={}),session,make_user(role='admin'))
        except RuntimeError: pass
    print({'test':'single_upload_commit_failure','stored_object_count':len(stored),'deleted_object_count':len(deleted),'persisted_staging_records':len(session.added)})

async def dns_rebinding_loopback():
    image = io.BytesIO(); Image.new('RGB',(256,256),'white').save(image,format='PNG')
    requests=[]
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append(self.path)
            self.send_response(200); self.send_header('Content-Type','image/png'); self.end_headers(); self.wfile.write(image.getvalue())
        def log_message(self,*args): pass
    server=ThreadingHTTPServer(('127.0.0.1',0),Handler)
    thread=threading.Thread(target=server.serve_forever,daemon=True); thread.start()
    original=socket.getaddrinfo; lookups=[]
    def rebinding_getaddrinfo(host,port,*args,**kwargs):
        normalized=host.decode() if isinstance(host,bytes) else host
        if normalized=='audit-rebind.invalid':
            lookups.append(normalized)
            address='93.184.216.34' if len(lookups)==1 else '127.0.0.1'
            return original(address,port,*args,**kwargs)
        return original(host,port,*args,**kwargs)
    async def inline_cpu(func,*args): return func(*args)
    async with httpx.AsyncClient(trust_env=False,follow_redirects=False) as client:
        async def getter(*args,**kwargs): return client
        with patch.object(socket,'getaddrinfo',rebinding_getaddrinfo),patch.object(image_processing,'run_cpu_bound',inline_cpu):
            data,mime = await image_processing.fetch_image_source(f'http://audit-rebind.invalid:{server.server_port}/private-probe.png', client_name='audit',client_getter=getter)
    server.shutdown(); server.server_close()
    print({'test':'dns_rebinding_loopback','dns_lookups':len(lookups),'loopback_requests':len(requests),'returned_bytes':len(data),'returned_mime':mime})

async def main():
    await release_claim_overlap()
    await single_commit_failure()
    await dns_rebinding_loopback()
asyncio.run(main())
