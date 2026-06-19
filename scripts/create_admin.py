#!/usr/bin/env python3
"""
Interactive admin user creation script.
Run: python scripts/create_admin.py
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.config import settings
from app.models.models import User, UserRole
from app.utils.auth import get_password_hash

engine = create_engine(settings.SYNC_DATABASE_URL)
Session = sessionmaker(bind=engine)

email    = input("Admin email: ").strip()
username = input("Username: ").strip()
password = input("Password (min 8 chars): ").strip()
fullname = input("Full name (optional): ").strip()

if len(password) < 8:
    print("Password too short")
    sys.exit(1)

db = Session()
try:
    if db.query(User).filter(User.email == email).first():
        print("Email already registered")
        sys.exit(1)
    user = User(
        email=email,
        username=username,
        password_hash=get_password_hash(password),
        full_name=fullname or None,
        role=UserRole.admin,
        is_active=True,
    )
    db.add(user)
    db.commit()
    print(f"Admin user '{username}' created successfully.")
finally:
    db.close()
