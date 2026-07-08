const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DB_PATH = process.env.TELEMETRY_DB_PATH || path.resolve(process.cwd(), 'telemetry.db');

let dbInstance = null;

function getDb() {
  if (dbInstance) return dbInstance;
  
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  
  dbInstance = new DatabaseSync(DB_PATH);
  
  // Initialize table
  dbInstance.exec(`
    CREATE TABLE IF NOT EXISTS telemetry_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trace_id TEXT NOT NULL,
      service_name TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      latency_ms REAL NOT NULL,
      timestamp TEXT NOT NULL,
      error_payload TEXT
    )
  `);
  
  return dbInstance;
}

function insertLog(log) {
  const db = getDb();
  const stmt = db.prepare(`
    INSERT INTO telemetry_logs (trace_id, service_name, endpoint, status_code, latency_ms, timestamp, error_payload)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  stmt.run(
    log.trace_id,
    log.service_name,
    log.endpoint,
    Number(log.status_code),
    Number(log.latency_ms),
    log.timestamp,
    log.error_payload || null
  );
}

function getAllLogs() {
  const db = getDb();
  const stmt = db.prepare('SELECT * FROM telemetry_logs');
  return stmt.all();
}

module.exports = {
  getDb,
  insertLog,
  getAllLogs,
  DB_PATH
};
