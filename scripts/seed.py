#!/usr/bin/env python3
"""
Seed script: creates the default admin user and a sample recipient group.
Run: python scripts/seed.py
"""
import sys
import os
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.config import settings
from app.models.models import Base, User, UserRole, RecipientGroup
from app.utils.auth import get_password_hash

engine = create_engine(settings.SYNC_DATABASE_URL, echo=False)
Session = sessionmaker(bind=engine)


def seed():
    db = Session()
    try:
        # Create tables (if not already present via schema.sql)
        Base.metadata.create_all(engine)

        # Admin user
        existing = db.query(User).filter(User.email == "admin@emailer.local").first()
        if not existing:
            admin = User(
                email="admin@emailer.local",
                username="admin",
                password_hash=get_password_hash("Admin@123"),
                full_name="System Administrator",
                role=UserRole.admin,
                is_active=True,
            )
            db.add(admin)
            print("✓ Admin user created  (admin@emailer.local / Admin@123)")
        else:
            print("  Admin user already exists, skipping")

        # Sample group
        existing_group = db.query(RecipientGroup).filter(RecipientGroup.name == "Default List").first()
        if not existing_group:
            group = RecipientGroup(name="Default List", description="Default recipient group")
            db.add(group)
            print("✓ Default recipient group created")
        else:
            print("  Default group already exists, skipping")

        db.commit()
        print("\nSeed completed successfully.")
    except Exception as e:
        db.rollback()
        print(f"Seed failed: {e}")
        sys.exit(1)
    finally:
        db.close()


if __name__ == "__main__":
    seed()
