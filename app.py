import asyncio
import base64
import json
import os
import socket
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import uvicorn
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from pywebpush import WebPushException, webpush
import gradio as gr
import spaces

@spaces.GPU
def _zero_gpu_noop():
    return "OK"

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
STORE_PATH = DATA_DIR / "store.json"
PORT = int(os.getenv("PORT", "7860"))
TZ_NAME = os.getenv("TZ", "Asia/Jakarta")
VAPID_SUBJECT = os.getenv("VAPID_SUBJECT", "mailto:tutor@jadwalles.local")

PUBLIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/styles.css": "styles.css",
    "/app.js": "app.js",
    "/manifest.json": "manifest.json",
    "/sw.js": "sw.js",
    "/icon.svg": "icon.svg",
}


def generate_vapid_keys() -> dict:
    priv = ec.generate_private_key(ec.SECP256R1())
    priv_bytes = priv.private_numbers().private_value.to_bytes(32, "big")
    pub_bytes = priv.public_key().public_bytes(Encoding.X962, PublicFormat.UncompressedPoint)
    return {
        "publicKey": base64.urlsafe_b64encode(pub_bytes).rstrip(b"=").decode("ascii"),
        "privateKey": base64.urlsafe_b64encode(priv_bytes).rstrip(b"=").decode("ascii"),
    }


def load_store() -> dict:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not STORE_PATH.exists():
        initial = {
            "vapidKeys": generate_vapid_keys(),
            "schedules": [],
            "settings": {"leadTimeMinutes": 15, "soundEnabled": True},
            "subscriptions": [],
            "notified": {},
        }
        STORE_PATH.write_text(json.dumps(initial, indent=2), encoding="utf-8")
        return initial

    data = json.loads(STORE_PATH.read_text(encoding="utf-8"))
    vk = data.get("vapidKeys") or {}
    if not vk.get("publicKey") or not vk.get("privateKey"):
        data["vapidKeys"] = generate_vapid_keys()
        STORE_PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    return data


store = load_store()


def save_store() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE_PATH.write_text(json.dumps(store, indent=2), encoding="utf-8")


def get_vapid_public_key() -> str:
    return os.getenv("VAPID_PUBLIC_KEY") or store["vapidKeys"]["publicKey"]


def get_vapid_private_key() -> str:
    return os.getenv("VAPID_PRIVATE_KEY") or store["vapidKeys"]["privateKey"]


def send_single_push(sub: dict, payload_str: str) -> str:
    try:
        webpush(
            subscription_info=sub,
            data=payload_str,
            vapid_private_key=get_vapid_private_key(),
            vapid_claims={"sub": VAPID_SUBJECT},
        )
        return "sent"
    except WebPushException as exc:
        status = getattr(exc.response, "status_code", None)
        if status in (404, 410):
            return "expired"
        print(f"Push error ({status}): {exc}")
        return "error"
    except Exception as exc:
        print(f"Push error: {exc}")
        return "error"


async def broadcast_push(payload_obj: dict) -> dict:
    subs = list(store.get("subscriptions", []))
    if not subs:
        return {"sent": 0, "removed": 0}

    payload_str = json.dumps(payload_obj)
    results = await asyncio.gather(
        *(asyncio.to_thread(send_single_push, sub, payload_str) for sub in subs)
    )

    expired_endpoints = {
        sub.get("endpoint")
        for sub, status in zip(subs, results)
        if status == "expired" and sub.get("endpoint")
    }
    sent = sum(1 for status in results if status == "sent")

    if expired_endpoints:
        store["subscriptions"] = [
            s for s in store["subscriptions"] if s.get("endpoint") not in expired_endpoints
        ]
        save_store()

    return {"sent": sent, "removed": len(expired_endpoints)}


def js_day_of_week(dt: datetime) -> int:
    # Python weekday(): Monday=0..Sunday=6 -> JS getDay(): Sunday=0..Saturday=6
    return (dt.weekday() + 1) % 7


def parse_date_time(date_key: str, time_str: str, tz: ZoneInfo) -> datetime:
    y, mo, d = map(int, date_key.split("-"))
    h, mi = map(int, time_str.split(":"))
    return datetime(y, mo, d, h, mi, 0, tzinfo=tz)


def get_next_occurrence(schedule: dict, now: datetime) -> dict | None:
    duration = int(schedule.get("duration") or 60)
    if schedule.get("type") == "once":
        spec_date = schedule.get("specificDate")
        if not spec_date:
            return None
        start = parse_date_time(spec_date, schedule["startTime"], now.tzinfo)
        end = start + timedelta(minutes=duration)
        if end <= now:
            return None
        return {"schedule": schedule, "start": start, "end": end, "dateKey": spec_date}

    target_day = int(schedule.get("dayOfWeek", 0))
    for offset in range(8):
        candidate = now + timedelta(days=offset)
        if js_day_of_week(candidate) != target_day:
            continue
        date_key = candidate.strftime("%Y-%m-%d")
        start = parse_date_time(date_key, schedule["startTime"], now.tzinfo)
        end = start + timedelta(minutes=duration)
        if end > now:
            return {"schedule": schedule, "start": start, "end": end, "dateKey": date_key}
    return None


async def check_and_send_scheduled_pushes() -> None:
    tz = ZoneInfo(TZ_NAME)
    now = datetime.now(tz)
    lead_minutes = int((store.get("settings") or {}).get("leadTimeMinutes", 15))
    notified = store.setdefault("notified", {})
    changed = False

    for schedule in store.get("schedules", []):
        occ = get_next_occurrence(schedule, now)
        if not occ:
            continue

        trigger_time = occ["start"] - timedelta(minutes=lead_minutes)
        diff_sec = (now - trigger_time).total_seconds()

        if 0 <= diff_sec <= 120:
            key = f"{schedule['id']}_{occ['dateKey']}_{lead_minutes}"
            if key not in notified:
                notified[key] = int(time.time() * 1000)
                changed = True

                lead_label = (
                    "Waktunya les sekarang!"
                    if lead_minutes == 0
                    else f"{lead_minutes} menit lagi les dimulai"
                )
                title = f"Les: {schedule['studentName']} ({schedule['subject']})"
                loc = f" • {schedule['location']}" if schedule.get("location") else ""
                body = f"{lead_label} • {schedule['startTime']}{loc}"

                await broadcast_push(
                    {"title": title, "body": body, "tag": key, "url": "./"}
                )

    if changed:
        cutoff = int(time.time() * 1000) - 14 * 86400 * 1000
        store["notified"] = {k: ts for k, ts in notified.items() if ts >= cutoff}
        save_store()


async def scheduler_loop() -> None:
    while True:
        try:
            await check_and_send_scheduled_pushes()
        except Exception as exc:
            print(f"Scheduler error: {exc}")
        await asyncio.sleep(15)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    task = asyncio.create_task(scheduler_loop())
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(lifespan=lifespan)

with gr.Blocks() as _hf_demo:
    gr.Markdown("JadwalLes API & Web Push")
    _btn = gr.Button("Status")
    _out = gr.Textbox()
    _btn.click(_zero_gpu_noop, outputs=_out)

app = gr.mount_gradio_app(app, _hf_demo, path="/gradio")


@app.get("/api/health")
async def api_health():
    return {
        "ok": True,
        "subscriptions": len(store.get("subscriptions", [])),
        "schedules": len(store.get("schedules", [])),
    }


@app.get("/api/vapid-public-key")
async def api_vapid_public_key():
    return {"publicKey": get_vapid_public_key()}


@app.get("/api/state")
async def api_state():
    return {
        "schedules": store.get("schedules", []),
        "settings": store.get("settings", {"leadTimeMinutes": 15, "soundEnabled": True}),
        "subscriptionCount": len(store.get("subscriptions", [])),
    }


@app.put("/api/schedules")
async def api_put_schedules(request: Request):
    body = await request.json()
    schedules = body.get("schedules") if isinstance(body, dict) else None
    if not isinstance(schedules, list):
        raise HTTPException(status_code=400, detail="schedules harus berupa array")
    store["schedules"] = schedules
    save_store()
    return {"ok": True, "count": len(schedules)}


@app.put("/api/settings")
async def api_put_settings(request: Request):
    body = await request.json()
    settings = body.get("settings") if isinstance(body, dict) else None
    if not isinstance(settings, dict):
        raise HTTPException(status_code=400, detail="settings tidak valid")
    store["settings"] = {
        "leadTimeMinutes": int(settings.get("leadTimeMinutes", 15)),
        "soundEnabled": bool(settings.get("soundEnabled", True)),
    }
    save_store()
    return {"ok": True, "settings": store["settings"]}


@app.post("/api/subscribe")
async def api_subscribe(request: Request):
    sub = await request.json()
    if not isinstance(sub, dict) or not sub.get("endpoint"):
        raise HTTPException(status_code=400, detail="Subscription tidak valid")
    subs = store.setdefault("subscriptions", [])
    if not any(s.get("endpoint") == sub["endpoint"] for s in subs):
        subs.append(sub)
        save_store()
    return {"ok": True, "subscriptionCount": len(subs)}


@app.post("/api/unsubscribe")
async def api_unsubscribe(request: Request):
    body = await request.json()
    endpoint = body.get("endpoint") if isinstance(body, dict) else None
    if not endpoint:
        raise HTTPException(status_code=400, detail="endpoint diperlukan")
    store["subscriptions"] = [
        s for s in store.get("subscriptions", []) if s.get("endpoint") != endpoint
    ]
    save_store()
    return {"ok": True, "subscriptionCount": len(store["subscriptions"])}


@app.post("/api/test-push")
async def api_test_push():
    if not store.get("subscriptions"):
        return JSONResponse(
            status_code=400,
            content={
                "error": 'Belum ada perangkat yang terdaftar. Klik "Aktifkan Notif" terlebih dahulu.'
            },
        )
    result = await broadcast_push(
        {
            "title": "Tes Push JadwalLes 🔔",
            "body": "Notifikasi ini dikirim langsung dari server meski browser ditutup!",
            "tag": f"test-{int(time.time() * 1000)}",
            "url": "./",
        }
    )
    return {"ok": True, **result}


@app.get("/{full_path:path}")
async def serve_static(full_path: str):
    req_path = f"/{full_path}"
    if req_path not in PUBLIC_FILES:
        raise HTTPException(status_code=404, detail="Not found")
    file_path = BASE_DIR / PUBLIC_FILES[req_path]
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(file_path)


def wait_for_port(host: str, port: int, timeout: float = 15.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind((host, port))
                return
            except OSError:
                time.sleep(0.5)


if __name__ == "__main__":
    wait_for_port("0.0.0.0", PORT)
    uvicorn.run(app, host="0.0.0.0", port=PORT)
