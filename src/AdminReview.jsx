import React, { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

const BUCKET = "student-id-documents";
const REASONS = [
  "The photo is blurry. Please upload a clearer one.",
  "The name on the ID does not match your profile.",
  "This does not look like a valid student ID.",
  "The ID is expired or not from University of Ibadan.",
];

function ago(iso) {
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  return `${Math.round(hrs / 24)} day(s) ago`;
}

const isPdf = (path) => /\.pdf$/i.test(path || "");

export default function AdminReview({ onCount }) {
  const [rows, setRows] = useState(null);
  const [urls, setUrls] = useState({});
  const [error, setError] = useState("");
  const [note, setNote] = useState({});
  const [rejecting, setRejecting] = useState(null);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState("");
  const [deleteFile, setDeleteFile] = useState(true);

  const load = useCallback(async () => {
    setError("");
    const { data, error: err } = await supabase.rpc("admin_pending_requests");
    if (err) {
      setError(err.message || "Could not load requests.");
      setRows([]);
      return;
    }
    setRows(data || []);
    onCount?.((data || []).length);
    const next = {};
    await Promise.all(
      (data || []).map(async (r) => {
        const { data: signed } = await supabase.storage.from(BUCKET).createSignedUrl(r.storage_path, 600);
        next[r.request_id] = signed?.signedUrl || "";
      }),
    );
    setUrls(next);
  }, [onCount]);

  useEffect(() => {
    load();
  }, [load]);

  async function decide(r, approve) {
    const reason = (note[r.request_id] || "").trim();
    if (!approve && !reason) {
      setError("Type a short reason first so the student knows what to fix.");
      return;
    }
    if (approve && !window.confirm(`Approve ${r.full_name}? They will be able to post, save and chat.`)) return;
    setBusy(r.request_id);
    setError("");
    const { error: err } = await supabase.rpc("admin_review_request", {
      p_request_id: r.request_id,
      p_approve: approve,
      p_note: approve ? null : reason,
    });
    if (err) {
      setError(err.message || "Could not save the decision.");
      setBusy(null);
      return;
    }
    if (deleteFile) await supabase.storage.from(BUCKET).remove([r.storage_path]);
    const left = (rows || []).filter((x) => x.request_id !== r.request_id);
    setRows(left);
    onCount?.(left.length);
    setRejecting(null);
    setBusy(null);
    setMessage(approve ? `✓ ${r.full_name} is approved.` : `${r.full_name} was rejected. They will see your reason.`);
  }

  return (
    <section className="adminPage">
      <div className="adminHead">
        <div>
          <h1>ID review</h1>
          <p>
            {rows === null ? "Loading…" : rows.length ? `${rows.length} waiting` : "Nobody is waiting. 🎉"}
          </p>
        </div>
        <button className="adminRefresh" onClick={load}>↻ Refresh</button>
      </div>

      <label className="adminDelete">
        <input type="checkbox" checked={deleteFile} onChange={(e) => setDeleteFile(e.target.checked)} />
        Delete the ID photo after I decide (recommended)
      </label>

      {message && <div className="adminOk" role="status">{message}</div>}
      {error && <div className="adminErr" role="alert">{error}</div>}

      {(rows || []).map((r) => {
        const url = urls[r.request_id];
        return (
          <article className="adminCard" key={r.request_id}>
            <div className="adminWho">
              <b>{r.full_name}</b>
              <small>{r.university}</small>
              <small>{r.email}</small>
              <small>Submitted {ago(r.submitted_at)}</small>
            </div>
            <div className="adminId">
              {!url ? (
                <span className="adminMissing">ID photo not available</span>
              ) : isPdf(r.storage_path) ? (
                <a href={url} target="_blank" rel="noreferrer">Open ID (PDF)</a>
              ) : (
                <a href={url} target="_blank" rel="noreferrer" title="Open full size">
                  <img src={url} alt={`ID card of ${r.full_name}`} />
                </a>
              )}
            </div>
            {rejecting === r.request_id ? (
              <div className="adminReject">
                <div className="adminReasons">
                  {REASONS.map((t) => (
                    <button key={t} onClick={() => setNote({ ...note, [r.request_id]: t })}>{t}</button>
                  ))}
                </div>
                <textarea
                  placeholder="Reason the student will see"
                  maxLength={300}
                  value={note[r.request_id] || ""}
                  onChange={(e) => setNote({ ...note, [r.request_id]: e.target.value })}
                />
                <div className="adminBtns">
                  <button className="adminNo" disabled={busy === r.request_id} onClick={() => decide(r, false)}>Send rejection</button>
                  <button className="adminCancel" onClick={() => setRejecting(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <div className="adminBtns">
                <button className="adminYes" disabled={busy === r.request_id} onClick={() => decide(r, true)}>✓ Approve</button>
                <button className="adminNo" disabled={busy === r.request_id} onClick={() => { setRejecting(r.request_id); setError(""); }}>Reject…</button>
              </div>
            )}
          </article>
        );
      })}
    </section>
  );
}
