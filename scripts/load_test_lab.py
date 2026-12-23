"""Load test: N simultaneous users against a local copy of the Lab server with production limits.

Usage (CPU only, no network beyond 127.0.0.1):
  BIONUCLEI_CHECKPOINT=/path/to/bionuclei_bbbc039.pt N=1000 python scripts/load_test_lab.py
Optional: SAMPLE_FILE=big.tif to upload a different image, FOLLOW=seconds to follow accepted jobs.
Wave 1: every user opens the Lab (health, algorithm list, guest session).
Wave 2: every user uploads an image at the same moment. Each user has its own address.
Prints status counts, latencies, health latency during the burst and the server's peak memory.
"""
import asyncio
import os
import secrets
import signal
import subprocess
import sys
import time
import json
import httpx
import psutil
PORT=8811; BASE=f"http://127.0.0.1:{PORT}"; N=int(os.environ.get("N","1000"))
REPO=os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SAMPLE=open(os.environ.get("SAMPLE_FILE",f"{REPO}/docs/assets/showcase/sample_bbbc039.tif"),"rb").read()
env=dict(os.environ, BIONUCLEI_CHECKPOINT=os.environ["BIONUCLEI_CHECKPOINT"], BIONUCLEI_JOB_DIR=os.environ.get("BIONUCLEI_JOB_DIR","/tmp/bionuclei-load-jobs"),
 BIONUCLEI_ALLOWED_ORIGINS="https://burhanabdullah.github.io", BIONUCLEI_TRUST_PROXY="1", BIONUCLEI_MAX_UPLOAD_BYTES="67108864",
 BIONUCLEI_DATA_KEY=secrets.token_urlsafe(32), BIONUCLEI_SIGNING_KEY=secrets.token_urlsafe(32), BIONUCLEI_RESULT_RETENTION_HOURS="1", PYTHONPATH=REPO+"/src:"+REPO)
srv=subprocess.Popen([sys.executable,"-m","uvicorn","webapp.community_app:app","--host","127.0.0.1","--port",str(PORT),"--log-level","warning"],cwd=REPO,env=env)
proc=psutil.Process(srv.pid); peak=[0]
def rss():
    try: return proc.memory_info().rss+sum(c.memory_info().rss for c in proc.children(recursive=True))
    except psutil.Error: return 0
def ip(i): return f"10.{(i>>16)&255}.{(i>>8)&255}.{i&255}"
def pct(v,p): v=sorted(v); return round(v[min(len(v)-1,int(p/100*len(v)))]*1000) if v else None

async def watch(stop, health_lat):
    async with httpx.AsyncClient(timeout=30) as c:
        while not stop.is_set():
            peak[0]=max(peak[0],rss()); t=time.perf_counter()
            try:
                r=await c.get(BASE+"/health",headers={"X-Forwarded-For":"10.255.255.254"}); health_lat.append(time.perf_counter()-t if r.status_code==200 else 99)
            except Exception: health_lat.append(99)
            await asyncio.sleep(0.25)

async def browse(c,i,res):
    h={"X-Forwarded-For":ip(i),"Origin":"https://burhanabdullah.github.io"}
    for method,path in (("GET","/health"),("GET","/algorithms"),("POST","/guest-session")):
        t=time.perf_counter()
        try: r=await c.request(method,BASE+path,headers=h); res.append((path,r.status_code,time.perf_counter()-t))
        except Exception as e: res.append((path,type(e).__name__,time.perf_counter()-t))

async def upload(c,i,res,jobs):
    h={"X-Forwarded-For":ip(5000+i),"Origin":"https://burhanabdullah.github.io"}
    try:
        g=await c.post(BASE+"/guest-session",headers=h); tok=g.json()["guest_token"]
        h["X-BioNuclei-Guest-Token"]=tok; t=time.perf_counter()
        r=await c.post(BASE+"/analyze",headers=h,files={"image":("sample.tif",SAMPLE,"image/tiff")},data={"analysis_modules":"nuclei,morphology,intensity"})
        res.append((r.status_code,r.headers.get("retry-after"),time.perf_counter()-t))
        if r.status_code==200: jobs.append((r.json()["job_id"],h))
    except Exception as e: res.append((type(e).__name__,None,0))

async def main():
    async with httpx.AsyncClient(timeout=5) as c:
        for _ in range(200):
            try:
                if (await c.get(BASE+"/health")).status_code==200: break
            except Exception: pass
            await asyncio.sleep(0.25)
    out={}
    limits=httpx.Limits(max_connections=N, max_keepalive_connections=0)
    # Wave 1: 1000 people open the Lab at once (health, algorithm list, guest session).
    stop=asyncio.Event(); hl=[]; w=asyncio.create_task(watch(stop,hl)); res=[]
    async with httpx.AsyncClient(timeout=120,limits=limits) as c:
        t0=time.perf_counter(); await asyncio.gather(*(browse(c,i,res) for i in range(N))); dt=time.perf_counter()-t0
    stop.set(); await w
    codes={}
    for p,s,_ in res: codes.setdefault(p,{}).setdefault(str(s),0); codes[p][str(s)]+=1
    lat=[d for _,s,d in res if s==200]
    out["wave1_open_lab"]={"users":N,"requests":len(res),"seconds":round(dt,1),"status":codes,"p50_ms":pct(lat,50),"p95_ms":pct(lat,95),"p99_ms":pct(lat,99),"health_during_p95_ms":pct(hl,95)}
    # Wave 2: the same number of people upload an image at the same moment.
    stop=asyncio.Event(); hl=[]; w=asyncio.create_task(watch(stop,hl)); res=[]; jobs=[]
    async with httpx.AsyncClient(timeout=180,limits=limits) as c:
        t0=time.perf_counter(); await asyncio.gather(*(upload(c,i,res,jobs) for i in range(N))); dt=time.perf_counter()-t0
        sc={}
        for s,_,_ in res: sc[str(s)]=sc.get(str(s),0)+1
        retry=all(ra for s,ra,_ in res if s==429)
        # follow accepted jobs to the end
        done={}; t1=time.perf_counter()
        while len(done)<len(jobs) and time.perf_counter()-t1<float(os.environ.get('FOLLOW','900')):
            for jid,h in jobs:
                if jid in done: continue
                r=await c.get(f"{BASE}/jobs/{jid}",headers=h)
                st=r.json().get("status") if r.status_code==200 else f"http{r.status_code}"
                if st in("completed","failed","error") or str(st).startswith("http"): done[jid]=st
            await asyncio.sleep(2)
        jt=time.perf_counter()-t1
    stop.set(); await w
    out["wave2_simultaneous_uploads"]={"users":N,"seconds_to_answer_all":round(dt,1),"status":sc,"every_429_has_retry_after":retry,
        "accepted_jobs":len(jobs),"job_outcomes":{k:list(done.values()).count(k) for k in set(done.values())},"seconds_to_finish_accepted":round(jt,1),
        "health_during_p95_ms":pct(hl,95),"health_failures":sum(1 for x in hl if x==99)}
    out["server_peak_memory_mb"]=round(peak[0]/1e6); out["server_alive_after"]=srv.poll() is None
    print(json.dumps(out,indent=2))
try: asyncio.run(main())
finally: srv.send_signal(signal.SIGTERM); srv.wait(20)
