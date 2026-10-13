import asyncio, io
from datetime import datetime,timedelta,timezone
from unittest.mock import patch
from PIL import Image
from app.main import app
from app.modules.catalog import service,uploads
from app.modules.catalog.models import Product,StagedProductUpload
from app.modules.catalog.uploads_router import _detect_image
from tests.conftest import FakeResult,FakeSession

async def main():
    url='http://localhost:9000/products/staged/2/probe.png'
    product=Product(id=10,sku='probe',name='probe',category='probe',stock=1,price=1)
    await service.sync_product_images(FakeSession([FakeResult(rows=[])]),product,service.normalized_image_urls([url]))
    pending=StagedProductUpload(id='probe',actor_user_id=2,object_key='products/staged/2/probe.png',public_url=url,mime_type='image/png',detected_format='png',size_bytes=100,status='pending',expires_at=datetime.now(timezone.utc)-timedelta(minutes=1))
    keys=[]
    async def delete(key,**kwargs): keys.append(key); return True
    with patch.object(uploads,'delete_object',delete):
        await uploads.cleanup_expired_uploads(FakeSession([FakeResult(rows=[pending])]))
    print({'test':'raw_staged_url_attachment','product_image_count':len(product.images),'staged_claim_required':False,'cleanup_deleted_referenced_image':bool(keys)})
    frames=[Image.new('RGB',(256,256),(n,0,0)) for n in range(17)]
    payload=io.BytesIO(); frames[0].save(payload,format='WEBP',save_all=True,append_images=frames[1:],duration=10,lossless=True)
    print({'test':'17_frame_product_upload','bytes':len(payload.getvalue()),'detected_image':_detect_image(payload.getvalue(),'image/webp')})
asyncio.run(main())
