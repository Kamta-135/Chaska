"""File storage abstraction (local disk in demo, Supabase Storage in production) with strict upload validation."""
from __future__ import annotations

import mimetypes
import os
import uuid
from pathlib import Path
from typing import Protocol

import httpx

from app.core.config import settings
from app.core.errors import bad_request, unavailable

IMAGE_MAGIC = {
    b"\x89PNG\r\n\x1a\n": ("image/png", "png"),
    b"\xff\xd8\xff": ("image/jpeg", "jpg"),
    b"RIFF": ("image/webp", "webp"),  # confirmed below (WEBP marker at offset 8)
}
DOC_MAGIC = {**IMAGE_MAGIC, b"%PDF": ("application/pdf", "pdf")}
MAX_BYTES = settings.max_upload_mb * 1024 * 1024


def sniff(data: bytes, allowed_docs: bool = False) -> tuple[str, str]:
    table = DOC_MAGIC if allowed_docs else IMAGE_MAGIC
    for magic, (mime, ext) in table.items():
        if data.startswith(magic):
            if magic == b"RIFF" and data[8:12] != b"WEBP":
                continue
            return mime, ext
    raise bad_request("invalid_file_type", "Unsupported file. Upload a PNG, JPG or WEBP image" + (" or a PDF." if allowed_docs else "."))


def validate_upload(data: bytes, declared_type: str | None, *, documents: bool = False) -> tuple[str, str]:
    if not data:
        raise bad_request("empty_file", "The file is empty.")
    if len(data) > MAX_BYTES:
        raise bad_request("file_too_large", f"File is too large (max {settings.max_upload_mb} MB).")
    mime, ext = sniff(data, documents)  # trust the bytes, not the client-supplied header
    if declared_type and declared_type.split(";")[0] not in (mime, "application/octet-stream") and not (mime == "image/jpeg" and declared_type == "image/jpg"):
        raise bad_request("type_mismatch", "The file content doesn't match its declared type.")
    return mime, ext


class Storage(Protocol):
    def save(self, data: bytes, folder: str, ext: str, *, private: bool) -> str: ...
    def read(self, path: str) -> tuple[bytes, str]: ...
    def public_url(self, path: str) -> str: ...


class LocalStorage:
    def __init__(self, root: str):
        self.root = Path(root).resolve()
        (self.root / "public").mkdir(parents=True, exist_ok=True)
        (self.root / "private").mkdir(parents=True, exist_ok=True)

    def save(self, data, folder, ext, *, private):
        rel = f"{'private' if private else 'public'}/{folder}/{uuid.uuid4().hex}.{ext}"
        dest = (self.root / rel).resolve()
        if not str(dest).startswith(str(self.root)):
            raise bad_request("invalid_path", "Invalid path.")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        return rel

    def read(self, path):
        p = (self.root / path).resolve()
        if not str(p).startswith(str(self.root)) or not p.is_file():
            raise bad_request("file_not_found", "File not found.")
        return p.read_bytes(), mimetypes.guess_type(p.name)[0] or "application/octet-stream"

    def public_url(self, path):
        return f"/media/{path.removeprefix('public/')}"


class SupabaseStorage:
    """Uses the Storage REST API with the service-role key (server side only)."""

    def _headers(self):
        return {"Authorization": f"Bearer {settings.supabase_service_role_key}", "apikey": settings.supabase_service_role_key}

    def save(self, data, folder, ext, *, private):
        bucket = settings.supabase_private_bucket if private else settings.supabase_public_bucket
        key = f"{folder}/{uuid.uuid4().hex}.{ext}"
        r = httpx.post(f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}", headers={**self._headers(), "Content-Type": mimetypes.types_map.get("." + ext, "application/octet-stream")}, content=data, timeout=20)
        if r.status_code >= 400:
            raise unavailable("storage_error", "Couldn't upload the file. Please try again.")
        return f"{bucket}/{key}"

    def read(self, path):
        bucket, _, key = path.partition("/")
        r = httpx.get(f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}", headers=self._headers(), timeout=20)
        if r.status_code >= 400:
            raise bad_request("file_not_found", "File not found.")
        return r.content, r.headers.get("content-type", "application/octet-stream")

    def public_url(self, path):
        return f"{settings.supabase_url}/storage/v1/object/public/{path}"


def get_storage() -> Storage:
    if settings.storage_provider == "supabase" and settings.supabase_url and settings.supabase_service_role_key:
        return SupabaseStorage()
    return LocalStorage(settings.storage_dir)
