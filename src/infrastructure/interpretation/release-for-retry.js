export function createReleaseForRetry(db, { clock } = {}) {
  return async function releaseForRetry({ job, reservation, gate, operationType = "interpretation_text" }) {
    if (!db?.prepare || typeof db.batch !== "function" || typeof clock?.now !== "function") {
      throw new TypeError("D1 and clock are required");
    }
    if (!job || typeof job.job_id !== "string" || typeof job.fencing_token !== "string") {
      throw new TypeError("A claimed job is required");
    }
    const value = clock.now();
    if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw new TypeError("Invalid clock value");
    const now = new Date(value).toISOString();
    const statements = [];
    if (reservation) {
      const release = gate.prepareRelease(reservation, operationType);
      if (!Array.isArray(release)) throw new TypeError("UsageGate.prepareRelease must return prepared statements");
      statements.push(...release);
    }
    statements.push(db.prepare(`
      UPDATE interpretation_jobs SET status='PENDING',lease_expires_at=NULL,fencing_token=NULL,
        current_reservation_id=NULL,generation=generation+1,updated_at=?,version=version+1
      WHERE job_id=? AND status='RUNNING' AND fencing_token=?
    `).bind(now, job.job_id, job.fencing_token));
    const results = await db.batch(statements);
    const last = results[results.length - 1];
    const changes = Number(last?.meta?.changes ?? last?.changes ?? 0);
    return Object.freeze({ status: changes === 1 ? "released" : "rejected" });
  };
}
