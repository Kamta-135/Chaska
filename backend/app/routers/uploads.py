"""Image uploads (avatars, dish/restaurant photos, review photos). Files are validated by content, not by extension."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, File, Form, UploadFile

from app.core.deps import get_current_user
from app.core.errors import forbidden
from app.models import User
from app.services import storage

router = APIRouter(prefix="/uploads", tags=["uploads"])

ALLOWED_ROLES = {
    "avatar": {"customer", "restaurant", "delivery", "admin"},
    "review": {"customer"},
    "dish": {"restaurant", "admin"},
    "restaurant": {"restaurant", "admin"},
}


@router.post("/image", status_code=201)
async def upload_image(purpose: Literal["avatar", "review", "dish", "restaurant"] = Form(...), file: UploadFile = File(...), user: User = Depends(get_current_user)):
    if user.role_name not in ALLOWED_ROLES[purpose]:
        raise forbidden("Your account can't upload this kind of image.", "upload_forbidden")
    data = await file.read(storage.MAX_BYTES + 1)
    _, ext = storage.validate_upload(data, file.content_type)
    store = storage.get_storage()
    path = store.save(data, f"{purpose}/{user.id}", ext, private=False)
    return {"url": store.public_url(path), "purpose": purpose}
