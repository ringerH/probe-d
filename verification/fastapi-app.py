import sys
import os
import asyncio
from fastapi import FastAPI

# Add sdk-py to sys.path to allow importing telemetry_tool_py directly
sys.path.append(os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'sdk-py')))

from telemetry_tool_py import TelemetryMiddleware

app = FastAPI()

# Add the TelemetryMiddleware
app.add_middleware(
    TelemetryMiddleware,
    service_name="fastapi-test-service",
    daemon_url="http://127.0.0.1:9090/ingest"
)

@app.get("/")
async def read_root():
    return {"message": "Hello from FastAPI"}

@app.get("/users/{user_id}")
async def read_user(user_id: int):
    return {"userId": user_id, "name": f"User {user_id}"}

@app.get("/slow")
async def slow_route():
    await asyncio.sleep(0.25)  # 250ms delay to trigger the warning threshold (> 200ms)
    return {"message": "This was slow"}

@app.get("/error")
async def error_route():
    raise Exception("This is a simulated FastAPI application error")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
