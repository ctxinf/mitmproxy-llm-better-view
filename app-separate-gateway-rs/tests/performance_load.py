"""Optional sustained synthetic SSE benchmark (pip install aiohttp psutil).
Usage: python tests/performance_load.py /path/to/gateway [duration_seconds]
The upstream and gateway bind only localhost; all databases use disposable files.
Set LLMV_BENCH_DIR to a directory on the disk under test (not a RAM disk).
"""
import argparse,asyncio,aiohttp,json,math,os,pathlib,psutil,socket,sqlite3,subprocess,sys,time,tempfile
from aiohttp import web
D=None
BIN=None
DURATION=20
FRAMES=16;INTERVAL=.2;FRAME_SIZE=65536
def port():
    with socket.socket() as s:
        s.bind(('127.0.0.1',0));return s.getsockname()[1]
async def upstream(req):
    # Read and parse full request as an actual JSON endpoint, no external network.
    await req.json()
    resp=web.StreamResponse(headers={'Content-Type':'text/event-stream'})
    await resp.prepare(req)
    for i in range(FRAMES):
        await asyncio.sleep(INTERVAL)
        stamp=time.monotonic_ns()
        frame=json.dumps({'i':i,'sent':stamp,'choices':[{'delta':{'content':'x'*FRAME_SIZE},'finish_reason':None}]},separators=(',',':'))
        await resp.write(('data: '+frame+'\n\n').encode())
    await resp.write(b'data: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n')
    await resp.write_eof()
    return resp
if len(sys.argv)>1 and sys.argv[1]=='upstream':
    app=web.Application(client_max_size=8*1024**2);app.router.add_post('/v1/chat/completions',upstream)
    web.run_app(app,host='127.0.0.1',port=int(sys.argv[2]),access_log=None,print=None);sys.exit()
def pct(values,p):return round(sorted(values)[max(0,math.ceil(len(values)*p)-1)],2) if values else None
def stat(v):return {'p50':pct(v,.5),'p95':pct(v,.95),'p99':pct(v,.99),'max':pct(v,1)}
async def ready(session,url,proc):
    for _ in range(100):
        if proc.poll() is not None:raise RuntimeError('process failed')
        try:
            async with session.get(url) as r:await r.read();return
        except aiohttp.ClientError:await asyncio.sleep(.05)
    raise RuntimeError('not ready')
def make_payload(size,multi):
    if multi:
        value={'model':'mock','messages':[{'role':'user','content':[{'type':'text','text':'Synthetic multimodal payload, no real image'},{'type':'image_url','image_url':{'url':'data:image/png;base64,'+'A'*size}}]}],'stream':True}
    else:value={'model':'mock','messages':[{'role':'user','content':'x'*size}],'stream':True}
    return json.dumps(value,separators=(',',':')).encode()
async def run(tag,rate,duration,size,proxy,up_port,multi):
    tasks=[];lat=[];ttfb=[];wait=[];lag=[];errors=[];complete_at=[];arrival_lag=[];rss=[];threads=[];max_waiting=0;max_active=0;active=0;queued=0
    gw=None;db=None;log=None
    sem=asyncio.Semaphore(128)
    direct=f'http://127.0.0.1:{up_port}/v1/chat/completions';url=direct
    payload=make_payload(size,multi)
    deadline=0
    try:
        async with aiohttp.ClientSession(connector=aiohttp.TCPConnector(limit=0,limit_per_host=0),timeout=aiohttp.ClientTimeout(total=90),read_bufsize=256*1024) as s:
            if proxy:
                db=D/f'{tag}.sqlite';assert not db.exists()
                p=port();url=f'http://127.0.0.1:{p}/proxy/mock/v1/chat/completions';admin=f'http://127.0.0.1:{p}/_admin'
                log=open(D/f'{tag}.log','w')
                gw=subprocess.Popen([str(BIN),'--listen','127.0.0.1','--port',str(p),'--db',str(db),'--no-auth'],stdout=log,stderr=log,env={**os.environ,'NO_PROXY':'127.0.0.1,localhost','no_proxy':'127.0.0.1,localhost'})
                await ready(s,admin+'/session',gw)
                async with s.put(admin+'/routes',json={'name':'mock','upstream':f'http://127.0.0.1:{up_port}','enabled':True}) as r:assert 200<=r.status<300,await r.text()
                proc=psutil.Process(gw.pid)
            start=time.monotonic();deadline=start+duration
            print(json.dumps({'phase':'start','tag':tag,'offer_qps':rate,'duration_s':duration,'max_active':128,'request_bytes':len(payload),'response_payload_bytes':FRAMES*FRAME_SIZE,'nominal_stream_s':FRAMES*INTERVAL}),flush=True)
            stop=asyncio.Event()
            async def monitor():
                nonlocal max_active,max_waiting
                last=0
                while not stop.is_set():
                    max_active=max(max_active,active);max_waiting=max(max_waiting,queued)
                    if gw:
                        rss.append(proc.memory_info().rss/1048576);threads.append(proc.num_threads())
                    elapsed=time.monotonic()-start
                    if elapsed-last>=5:
                        last=elapsed
                        print(json.dumps({'phase':'progress','tag':tag,'elapsed_s':round(elapsed,1),'sent_or_scheduled':len(tasks),'completed':len(lat),'active':active,'queued':queued,'rss_MiB':round(rss[-1],1) if rss else None}),flush=True)
                    await asyncio.sleep(.1)
            async def req(scheduled):
                nonlocal active,queued,max_active,max_waiting
                queued+=1;max_waiting=max(queued,max_waiting)
                async with sem:
                    queued-=1;active+=1;max_active=max(active,max_active)
                    sent=time.monotonic();wait.append((sent-scheduled)*1000)
                    try:
                        async with s.post(url,data=payload,headers={'Content-Type':'application/json'}) as r:
                            if r.status!=200:
                                errors.append((r.status,(await r.text())[:100]));return
                            index=0;length=0
                            async for line in r.content:
                                if line.startswith(b'data: ') and b'"sent"' in line[:100]:
                                    v=json.loads(line[6:]);length+=len(v['choices'][0]['delta']['content']);index+=1
                                    if index==1:ttfb.append((time.monotonic()-sent)*1000)
                                    lag.append((time.monotonic_ns()-v['sent'])/1e6)
                            assert index==FRAMES and length==FRAMES*FRAME_SIZE,(index,length)
                        done=time.monotonic();lat.append((done-sent)*1000);complete_at.append(done)
                    except Exception as e:errors.append(repr(e))
                    finally:active-=1
            mon=asyncio.create_task(monitor())
            for i in range(int(rate*duration)):
                scheduled=start+i/rate
                await asyncio.sleep(max(0,scheduled-time.monotonic()))
                arrival_lag.append((time.monotonic()-scheduled)*1000)
                tasks.append(asyncio.create_task(req(scheduled)))
            await asyncio.sleep(max(0,deadline-time.monotonic()))
            pending=sum(not t.done() for t in tasks)
            await asyncio.gather(*tasks);stop.set();await mon
            elapsed=time.monotonic()-start
            result={'phase':'result','tag':tag,'offer_qps':rate,'duration_s':duration,'success':len(lat),'errors':errors[:3],'total_drain_s':round(elapsed,2),'finished_by_end':sum(x<=deadline for x in complete_at),'pending_at_end':pending,'peak_active':max_active,'peak_queued':max_waiting,'client_queue_delay_ms':stat(wait),'arrival_scheduler_lag_ms':stat(arrival_lag),'ttfb_ms':stat(ttfb),'total_ms':stat(lat),'sse_frame_lag_ms':stat(lag),'peak_gateway_RSS_MiB':round(max(rss),1) if rss else None,'peak_threads':max(threads) if threads else None}
            if db:
                # Writer may still have pending commits after the last byte forwarded.
                persisted_deadline=time.monotonic()+60
                while True:
                    async with s.get(admin+'/info') as r:
                        assert r.status==200
                        info=await r.json()
                    perf=info.get('performance',{})
                    slots=perf.get('storage',{}).get('queue_slots_used',0)+perf.get('storage',{}).get('writer_active_commands',0)
                    with sqlite3.connect(db) as conn:
                        pending=conn.execute("SELECT count(*) FROM flows WHERE state='pending'").fetchone()[0]
                    if not slots and not pending or time.monotonic()>=persisted_deadline:break
                    await asyncio.sleep(.1)
                result['performance']=perf
                result['persist_drain_s']=round(time.monotonic()-start,2)
                with sqlite3.connect(db) as conn:
                    result['capture_counts']=conn.execute('SELECT state,count(*),sum(req_bytes),sum(res_bytes) FROM flows GROUP BY state').fetchall()
                    split=conn.execute("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='request_bodies')").fetchone()[0]
                    result['actual_saved_payload_bytes']=conn.execute('SELECT COALESCE((SELECT sum(length(request_body)) FROM flows),0)+COALESCE((SELECT sum(length(data)) FROM chunks),0)'+('+COALESCE((SELECT sum(length(data)) FROM request_bodies),0)' if split else '')).fetchone()[0]
                    result['truncated_counts']=conn.execute('SELECT sum(req_truncated),sum(res_truncated) FROM flows').fetchone()
                result['db_bytes']=db.stat().st_size
                wal=pathlib.Path(str(db)+'-wal');result['wal_bytes']=wal.stat().st_size if wal.exists() else 0
            print(json.dumps(result),flush=True)
    finally:
        if gw:gw.terminate();gw.wait(timeout=15)
        if log:log.close()
        # Disposable test DB, generated solely from synthetic payloads.
        if db:
            for p in [db,pathlib.Path(str(db)+'-shm'),pathlib.Path(str(db)+'-wal')]:
                p.unlink(missing_ok=True)
async def main():
    p=port();up=subprocess.Popen([sys.executable,__file__,'upstream',str(p)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        async with aiohttp.ClientSession() as s:await ready(s,f'http://127.0.0.1:{p}',up)
        cases=[("256KiB",256*1024,False),("3MiB",3*1024**2,True)]
        for name,size,multi in cases:
            if CASE != "both" and CASE != name: continue
            if not SKIP_DIRECT:
                await run(f'direct-{name}-{RATE}qps',RATE,min(DURATION,12),size,False,p,multi)
            await run(f'gateway-{name}-{RATE}qps',RATE,DURATION,size,True,p,multi)
    finally:
        up.terminate();up.wait(timeout=10)
if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("binary",type=pathlib.Path)
    parser.add_argument("duration",type=int,nargs="?",default=20)
    parser.add_argument("--case",choices=("both","256KiB","3MiB"),default="both")
    parser.add_argument("--rate",type=int,default=32)
    parser.add_argument("--skip-direct",action="store_true")
    args=parser.parse_args()
    if args.duration<=0 or args.rate<=0:parser.error("duration and rate must be positive")
    BIN=args.binary.resolve();DURATION=args.duration;CASE=args.case;RATE=args.rate;SKIP_DIRECT=args.skip_direct
    with tempfile.TemporaryDirectory(prefix='llmv-perf-',dir=os.environ.get('LLMV_BENCH_DIR')) as tmp:
        D=pathlib.Path(tmp)
        asyncio.run(main())
