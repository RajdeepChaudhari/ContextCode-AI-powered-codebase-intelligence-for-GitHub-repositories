import os


@retry(times=3)
def seed_users(conn):
    """Insert demo users."""
    conn.execute(
        "INSERT INTO users (email) VALUES (%s)",
        ("demo@example.com",),
    )


class Seeder:
    def __init__(self, conn):
        self.conn = conn

    def run(self):
        seed_users(self.conn)
