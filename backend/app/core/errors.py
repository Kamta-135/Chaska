"""Structured API errors. Every failure returns:

    {"error": {"code": "restaurant_closed", "message": "Restaurant is currently closed.", "details": {...}}}
"""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any | None = None):
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        super().__init__(message)


def bad_request(code: str, message: str, details: Any | None = None) -> ApiError:
    return ApiError(400, code, message, details)


def unauthorized(message: str = "Please sign in to continue.", code: str = "unauthorized") -> ApiError:
    return ApiError(401, code, message)


def forbidden(message: str = "You do not have permission to do that.", code: str = "forbidden") -> ApiError:
    return ApiError(403, code, message)


def not_found(message: str = "We couldn't find that.", code: str = "not_found") -> ApiError:
    return ApiError(404, code, message)


def conflict(code: str, message: str, details: Any | None = None) -> ApiError:
    return ApiError(409, code, message, details)


def unavailable(code: str, message: str) -> ApiError:
    return ApiError(503, code, message)


def _payload(code: str, message: str, details: Any | None = None) -> dict:
    body: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        body["details"] = details
    return {"error": body}


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def _api_error(_: Request, exc: ApiError):
        return JSONResponse(status_code=exc.status, content=_payload(exc.code, exc.message, exc.details))

    @app.exception_handler(StarletteHTTPException)
    async def _http_error(_: Request, exc: StarletteHTTPException):
        code = {401: "unauthorized", 403: "forbidden", 404: "not_found", 405: "method_not_allowed"}.get(exc.status_code, "http_error")
        return JSONResponse(status_code=exc.status_code, content=_payload(code, str(exc.detail)))

    @app.exception_handler(RequestValidationError)
    async def _validation_error(_: Request, exc: RequestValidationError):
        fields = []
        for err in exc.errors():
            loc = ".".join(str(p) for p in err.get("loc", []) if p not in ("body", "query", "path"))
            fields.append({"field": loc, "message": err.get("msg", "Invalid value")})
        first = fields[0]["message"] if fields else "Invalid input"
        msg = f"{fields[0]['field']}: {first}" if fields and fields[0]["field"] else first
        return JSONResponse(status_code=422, content=_payload("validation_error", msg, {"fields": fields}))

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception):  # pragma: no cover - safety net
        import logging

        logging.getLogger("chaska").exception("Unhandled error", exc_info=exc)
        return JSONResponse(status_code=500, content=_payload("internal_error", "Something went wrong on our side. Please try again."))
