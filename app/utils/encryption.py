# File: emailer/app/utils/encryption.py
from cryptography.fernet import Fernet
from app.config import settings
import base64
import hashlib
import logging

logger = logging.getLogger(__name__)


def _get_fernet() -> Fernet:
    key = settings.SMTP_ENCRYPTION_KEY
    if not key:
        # Derive from app secret if no explicit key
        key = base64.urlsafe_b64encode(
            hashlib.sha256(settings.APP_SECRET_KEY.encode()).digest()
        ).decode()
    # Ensure valid Fernet key length (32 bytes -> 44 chars base64)
    if len(key) != 44:
        key = base64.urlsafe_b64encode(
            hashlib.sha256(key.encode()).digest()
        ).decode()
    return Fernet(key.encode())


def encrypt_password(plain_password: str) -> str:
    f = _get_fernet()
    return f.encrypt(plain_password.encode()).decode()


def decrypt_password(encrypted_password: str) -> str:
    f = _get_fernet()
    return f.decrypt(encrypted_password.encode()).decode()
