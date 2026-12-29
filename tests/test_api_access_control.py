"""Access control on the analysis server's job API, tested as an outside attacker would try it.

One guest owns a job. Another guest, a visitor with no token, and garbage tokens or job ids must not read,
download, preview, list or delete it, and malformed input must give a 4xx answer, never a crash (500).
Storage-level isolation is tested in tests/test_secure_storage.py; this file tests the HTTP routes.
"""
from __future__ import annotations

from datetime import timedelta

import pytest
from fastapi.testclient import TestClient

OWNER = "o" * 43  # guest tokens are any string of 32+ characters; the server keeps only their SHA-256
OTHER = "x" * 43


@pytest.fixture
def api(tmp_path, monkeypatch):
    import hashlib

    import webapp.community as module
    monkeypatch.setattr(module, "JOB_ROOT", tmp_path / "jobs")
    monkeypatch.setattr(module, "DB_PATH", tmp_path / "jobs" / "jobs.sqlite3")
    module.JOB_ROOT.mkdir(parents=True, exist_ok=True)
    owner_id = "guest:" + hashlib.sha256(OWNER.encode()).hexdigest()
    with module.DB_LOCK, module._db() as conn:
        now = module._now()
        conn.execute(
            "INSERT INTO jobs(id,status,created_at,updated_at,expires_at,user_id,input_name,retained_copy,research_consent,algorithm_profile,analysis_modules) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            ("job-owned-1", "completed", now.isoformat(), now.isoformat(), (now + timedelta(hours=1)).isoformat(), owner_id, "x.tif", 0, 0, "auto", "nuclei"),
        )
        conn.commit()
    from webapp.community_app import app
    # Each test comes from its own address, so these many requests never use up the rate-limit budget that
    # other test files share with the same app (tests/test_community_limits.py expects a fresh one).
    api.n = getattr(api, "n", 0) + 1
    return TestClient(app, raise_server_exceptions=False, client=(f"198.51.100.{api.n % 250 + 1}", 50000))


ROUTES = [
    ("get", "/jobs/job-owned-1"),
    ("get", "/jobs/job-owned-1/progress"),
    ("get", "/jobs/job-owned-1/download"),
    ("get", "/jobs/job-owned-1/files/results.json"),
    ("get", "/jobs/job-owned-1/preview/overlay.tif"),
    ("delete", "/jobs/job-owned-1/research-copy"),
    ("delete", "/jobs/job-owned-1"),
]


def guest(token):
    return {"X-BioNuclei-Guest-Token": token}


def test_the_owner_can_see_the_job(api):
    r = api.get("/jobs/job-owned-1", headers=guest(OWNER))
    assert r.status_code == 200 and r.json()["status"] == "completed"
    assert [j["job_id"] if "job_id" in j else j.get("id") for j in api.get("/jobs", headers=guest(OWNER)).json()["jobs"]] == ["job-owned-1"]


@pytest.mark.parametrize("method,path", ROUTES)
def test_another_guest_cannot_reach_the_job(api, method, path):
    r = getattr(api, method)(path, headers=guest(OTHER))
    assert r.status_code == 404, (path, r.status_code, r.text[:200])
    assert api.get("/jobs/job-owned-1", headers=guest(OWNER)).status_code == 200  # still there after the attempt


def test_another_guest_lists_nothing(api):
    assert api.get("/jobs", headers=guest(OTHER)).json()["jobs"] == []


@pytest.mark.parametrize("method,path", ROUTES + [("get", "/jobs"), ("post", "/analyze")])
@pytest.mark.parametrize("headers", [{}, guest("short"), {"Authorization": "Bearer not-a-real-session"}, {"Authorization": "Basic YWRtaW46YWRtaW4="}])
def test_no_valid_token_is_refused(api, method, path, headers):
    r = getattr(api, method)(path, headers=headers)
    assert r.status_code in (401, 403, 422, 503), (path, headers, r.status_code, r.text[:200])
    assert r.status_code != 200


@pytest.mark.parametrize("job_id", ["..", "..%2F..%2Fetc%2Fpasswd", "%2e%2e", "job-owned-1%00", "' OR '1'='1", "job-owned-1;DROP TABLE jobs", "a" * 5000])
def test_hostile_job_ids_give_404_not_a_crash(api, job_id):
    for path in (f"/jobs/{job_id}", f"/jobs/{job_id}/progress", f"/jobs/{job_id}/files/results.json", f"/jobs/{job_id}/download"):
        r = api.get(path, headers=guest(OWNER))
        if r.status_code == 200:  # "/jobs/.." is normalised to "/" by the client: the public status page, no job data
            assert path == "/jobs/.." and "job-owned-1" not in r.text and r.json().get("service"), (path, r.text[:200])
        else:
            assert r.status_code in (400, 404, 422), (path, r.status_code)
    assert api.get("/jobs/job-owned-1", headers=guest(OWNER)).status_code == 200  # the table survived


@pytest.mark.parametrize("name", ["../../etc/passwd", "..%2Fjobs.sqlite3", "jobs.sqlite3", "results.json/../../x", "key.bin"])
def test_hostile_file_names_are_refused(api, name):
    r = api.get(f"/jobs/job-owned-1/files/{name}", headers=guest(OWNER))
    assert r.status_code in (400, 404), (name, r.status_code)


def test_admin_backup_needs_its_own_token(api):
    for h in ({}, guest(OWNER), {"X-BioNuclei-Backup-Token": "x" * 40}):
        assert api.get("/admin/backup", headers=h).status_code in (401, 403, 503)
