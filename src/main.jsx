import React, { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { supabase } from "./supabase";
import AdminReview from "./AdminReview.jsx";
import AuthGate from "./AuthGate";
import { VerificationContext } from "./verification-context";
import {
  createListing,
  createWant,
  fetchMarketplace,
  markWantReceived,
  sendChatMessage,
  startListingConversation,
  startWantConversation,
  submitReport,
  toggleSavedListing,
  deleteListing,
  closeListing,
  deleteWant,
  deleteMyAccount,
} from "./marketplace-api";
import "./styles.css";
import "./listing-form.css";
import "./password-visibility.css";
const CATS = [
  "All",
  "Fashion",
  "Education",
  "Hostel & Living",
  "Electronics",
  "Beauty & Personal Care",
  "Entertainment",
  "Other",
];
function load(k, f) {
  try {
    return JSON.parse(localStorage.getItem(k)) ?? f;
  } catch {
    return f;
  }
}
function save(k, v) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage unavailable (private mode): the app still works, unread state just won't persist */
  }
}
// ---- unread + notifications (worked out from the chats already loaded; the "last read" mark is kept on this device)
const latestFromThem = (c) =>
  c.messages.reduce((t, m) => (m.from === "them" && m.at > t ? m.at : t), 0);
const unreadOf = (c, reads) =>
  c.messages.filter((m) => m.from === "them" && m.at > (reads[c.id] || 0)).length;
// remember where the student was, so refreshing or coming back does not throw them to Home
const PAGES = ["home", "explore", "matches", "want", "chat", "profile", "admin"];
function remembered(key, allowed, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v && (!allowed || allowed.includes(v)) ? v : fallback;
  } catch {
    return fallback;
  }
}
const dayKey = (ms) => new Date(ms).toDateString();
const clockLabel = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
function dayLabel(ms) {
  const d = new Date(ms);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}
function timeLabel(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (d.toDateString() === new Date().toDateString())
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toLocaleDateString([], { month: "short", day: "numeric" });
}
// has this person told me they have the want (a message from them quoting it)?
const repliedTo = (c, wantId) => c.messages.some((m) => m.from === "them" && m.ref && m.ref.kind === "want" && m.ref.id === wantId);
// have I told them I have it?
const iRepliedTo = (c, wantId) => c.messages.some((m) => m.from === "me" && m.ref && m.ref.kind === "want" && m.ref.id === wantId);
const firstOf = (name) => String(name || "").trim().split(/\s+/)[0] || "there";
// have I already sent a message about this item/want in this chat?
const alreadyAbout = (chat, kind, id) =>
  Boolean(chat) && chat.messages.some((m) => m.from === "me" && m.ref && m.ref.kind === kind && m.ref.id === id);
const initials = (name) => String(name || "ST").trim().slice(0, 2).toUpperCase();
function buildNotifications(chats, unreadByChat, reads, ready, wants, userId) {
  if (!ready) return [];
  const list = [];
  chats.forEach((c) => {
    const unread = unreadByChat[c.id] || 0;
    if (!unread) return;
    const fresh = c.messages.filter((m) => m.from === "them" && m.at > (reads[c.id] || 0));
    const last = fresh[fresh.length - 1];
    // someone answered my want
    const answered = [...fresh].reverse().find(
      (m) => m.ref && m.ref.kind === "want" && wants.some((w) => w.id === m.ref.id && w.owner_id === userId),
    );
    // someone is interested in one of my listings
    const interested = [...fresh].reverse().find((m) => m.ref && m.ref.kind === "listing");
    if (answered)
      list.push({ id: `m:${c.id}:${answered.at}`, chatId: c.id, kind: "response", unseen: true, title: `${c.with} has what you wanted`, text: `“${answered.ref.title}” · tap to chat`, at: last.at });
    else if (interested)
      list.push({ id: `m:${c.id}:${interested.at}`, chatId: c.id, kind: "interest", unseen: true, title: `${c.with} is interested`, text: `“${interested.ref.title}”`, at: last.at });
    else
      list.push({ id: `m:${c.id}:${last.at}`, chatId: c.id, kind: "message", unseen: true, title: c.with, text: unread > 1 ? `${unread} new messages` : last.text, at: last.at });
  });
  return list.sort((a, b) => b.at - a.at).slice(0, 20);
}
function App() {
  const [user, setUser] = useState(() => load("needly_user", null)),
    [items, setItems] = useState([]),
    [wants, setWants] = useState([]),
    [saved, setSaved] = useState([]),
    [chats, setChats] = useState([]),
    [page, setPage] = useState(() => remembered("needly_page", PAGES, "home")),
    [isAdmin, setIsAdmin] = useState(false),
    [draft, setDraft] = useState(null),
    [closing, setClosing] = useState(null),
    [adminPending, setAdminPending] = useState(0),
    [selected, setSelected] = useState(null),
    [showPost, setShowPost] = useState(false),
    [dataLoading, setDataLoading] = useState(true),
    [dataError, setDataError] = useState(""),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState("All"),
    [mode, setMode] = useState("All"),
    [menuOpen, setMenuOpen] = useState(false),
    [verifyPrompt, setVerifyPrompt] = useState(null),
    [activeChat, setActiveChat] = useState(() => remembered("needly_chat", null, null)),
    [reads, setReads] = useState({}),
    [readsReady, setReadsReady] = useState(false),
    [bellOpen, setBellOpen] = useState(false);
  const verification = useContext(VerificationContext);
  const baseTitle = useRef(document.title || "Needly");
  useEffect(() => save("needly_user", user), [user]);
  useEffect(() => {
    try {
      localStorage.setItem("needly_page", page);
      if (activeChat) localStorage.setItem("needly_chat", activeChat);
      else localStorage.removeItem("needly_chat");
    } catch {
      /* storage can be blocked; the app still works */
    }
  }, [page, activeChat]);

  // is this person one of the admins? (the database decides, never the browser)
  useEffect(() => {
    let active = true;
    (async () => {
      const { data, error } = await supabase.rpc("is_admin");
      if (!active) return;
      const admin = !error && data === true;
      setIsAdmin(admin);
      if (!admin) setPage((p) => (p === "admin" ? "home" : p));
      if (admin) {
        const pending = await supabase.rpc("admin_pending_requests");
        if (active && !pending.error) setAdminPending((pending.data || []).length);
      }
    })();
    return () => {
      active = false;
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user?.id) return undefined;
    let active = true;
    const loadMarketplace = async () => {
      try {
        const data = await fetchMarketplace(user.id);
        if (!active) return;
        setItems(data.items);
        setWants(data.wants);
        setSaved(data.saved);
        setChats(data.chats);
        setDataError("");
      } catch (error) {
        if (active) setDataError(error.message || "Could not load the marketplace.");
      } finally {
        if (active) setDataLoading(false);
      }
    };
    loadMarketplace();
    const channel = supabase
      .channel(`needly-marketplace-${user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "listings" }, loadMarketplace)
      .on("postgres_changes", { event: "*", schema: "public", table: "wanted_items" }, loadMarketplace)
      .on("postgres_changes", { event: "*", schema: "public", table: "conversations" }, loadMarketplace)
      .on("postgres_changes", { event: "*", schema: "public", table: "messages" }, loadMarketplace)
      .subscribe();
    // Safety net if the live connection drops (common on mobile data): refresh when the tab is shown again and every 45s.
    const refresh = () => document.visibilityState === "visible" && loadMarketplace();
    document.addEventListener("visibilitychange", refresh);
    const poll = window.setInterval(refresh, 45000);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", refresh);
      window.clearInterval(poll);
      supabase.removeChannel(channel);
    };
  }, [user?.id]);
  // First load on this device: treat existing chats as already read so old messages don't all show as new.
  useEffect(() => {
    if (!user?.id || dataLoading || readsReady) return;
    const storedReads = load(`needly_reads_${user.id}`, null);
    if (storedReads) setReads(storedReads);
    else {
      const seed = {};
      chats.forEach((c) => (seed[c.id] = latestFromThem(c)));
      setReads(seed);
      save(`needly_reads_${user.id}`, seed);
    }
    setReadsReady(true);
  }, [user?.id, dataLoading, chats, readsReady]);
  function markRead(chat) {
    const t = latestFromThem(chat);
    if (!t) return;
    setReads((cur) => {
      if ((cur[chat.id] || 0) >= t) return cur;
      const next = { ...cur, [chat.id]: t };
      save(`needly_reads_${user.id}`, next);
      return next;
    });
  }
  const unreadByChat = useMemo(() => {
    const out = {};
    if (readsReady)
      chats.forEach((c) => {
        const n = unreadOf(c, reads);
        if (n) out[c.id] = n;
      });
    return out;
  }, [chats, reads, readsReady]);
  const unreadTotal = Object.values(unreadByChat).reduce((a, b) => a + b, 0);
  const notifications = useMemo(
    () => buildNotifications(chats, unreadByChat, reads, readsReady, wants, user?.id),
    [chats, unreadByChat, reads, readsReady, wants, user?.id],
  );
  const bellCount = notifications.filter((n) => n.unseen).length;
  useEffect(() => {
    document.title = unreadTotal
      ? `(${unreadTotal > 99 ? "99+" : unreadTotal}) ${baseTitle.current}`
      : baseTitle.current;
  }, [unreadTotal]);
  // Reading a conversation marks it read (also when a new message arrives while it is open).
  useEffect(() => {
    if (page !== "chat" || !activeChat || !readsReady) return;
    const c = chats.find((x) => x.id === activeChat);
    if (c) {
      markRead(c);
    }
  }, [page, activeChat, chats, readsReady]);
  useEffect(() => {
    if (!bellOpen) return undefined;
    const onKey = (e) => e.key === "Escape" && setBellOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [bellOpen]);
  function openChat(chatId) {
    setActiveChat(chatId);
    setPage("chat");
    setBellOpen(false);
    setMenuOpen(false);
  }
  function markAllRead() {
    chats.forEach(markRead);
  }
  function navigate(p) {
    if (p === "chat") setActiveChat(null);
    setPage(p);
  }
  const filtered = useMemo(
    () =>
      items.filter(
        (i) =>
          (category === "All" || i.category === category) &&
          (mode === "All" || i.mode === mode) &&
          (!query ||
            `${i.title} ${i.description} ${i.category} ${i.want}`
              .toLowerCase()
              .includes(query.toLowerCase())),
      ),
    [items, category, mode, query],
  );
  async function post(data) {
    if (!user?.verified) {
      setVerifyPrompt("post an item");
      return false;
    }
    try {
      const listing = await createListing(data, user);
      setItems((current) => [listing, ...current]);
      setDataError("");
      setShowPost(false);
      setPage("explore");
      return true;
    } catch (error) {
      setDataError(error.message || "Could not publish the listing.");
      return false;
    }
  }
  async function startChat(item) {
    if (!user?.verified) {
      setVerifyPrompt("start a chat");
      return;
    }
    try {
      const conversation = await startListingConversation(item, user);
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      setSelected(null);
      if (!alreadyAbout(data.chats.find((x) => x.id === conversation.id), "listing", item.id))
        setDraft({
          nonce: Date.now(),
          chatId: conversation.id,
          ref: { kind: "listing", id: item.id, title: item.title },
          text: `Hi ${firstOf(item.owner)}! Is this still available? When and where on campus could we meet?`,
        });
      setActiveChat(conversation.id);
      setPage("chat");
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not start this conversation.");
    }
  }
  async function startWantChat(want) {
    if (!user?.verified) {
      setVerifyPrompt("reply to a want");
      return;
    }
    try {
      const conversation = await startWantConversation(want, user);
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      if (!alreadyAbout(data.chats.find((x) => x.id === conversation.id), "want", want.id))
        setDraft({
          nonce: Date.now(),
          chatId: conversation.id,
          ref: { kind: "want", id: want.id, title: want.title },
          text: `Hi ${firstOf(want.owner)}! I saw your request and I have one. When and where on campus would suit you to meet?`,
        });
      setActiveChat(conversation.id);
      setPage("chat");
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not respond to this request.");
    }
  }
  async function addWant(data) {
    if (!user?.verified) {
      setVerifyPrompt("post a want");
      return false;
    }
    try {
      const want = await createWant(data, user);
      setWants((current) => [want, ...current]);
      setDataError("");
      return true;
    } catch (error) {
      setDataError(error.message || "Could not post this request.");
      return false;
    }
  }
  async function finishListing(item) {
    if (!user?.verified) return;
    const word = item.mode === "Give" ? "given away" : item.mode === "Swap" ? "swapped" : "sold";
    if (!window.confirm(`Mark "${item.title}" as ${word}? It will disappear from Explore.`)) return;
    try {
      await closeListing(item.id, user.id);
      setItems((current) => current.filter((x) => x.id !== item.id));
      setSelected(null);
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not update the listing.");
    }
  }
  async function removeListing(id) {
    if (!user?.verified) return;
    if (!window.confirm("Delete this listing permanently?")) return;
    try {
      await deleteListing(id, user.id);
      setItems((current) => current.filter((item) => item.id !== id));
      setSelected(null);
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not delete the listing.");
    }
  }

  // tapping Delete / "I got it" first opens a small question box (see WantCloseDialog)
  function askDelete(id) {
    if (!user?.verified) return;
    const want = wants.find((w) => w.id === id);
    if (want) setClosing({ kind: "delete", want, helpers: chats.filter((c) => repliedTo(c, id)) });
  }
  function askReceived(id) {
    if (!user?.verified) return;
    const want = wants.find((w) => w.id === id);
    if (want) setClosing({ kind: "got", want, helpers: chats.filter((c) => repliedTo(c, id)) });
  }
  async function doDeleteWant() {
    const { want } = closing;
    setClosing(null);
    try {
      await deleteWant(want.id, user.id);
      setWants((current) => current.filter((w) => w.id !== want.id));
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not delete the request.");
    }
  }
  async function doReceived(helperChat) {
    const { want } = closing;
    setClosing(null);
    try {
      await markWantReceived(want, user.id);
      setWants((current) => current.filter((w) => w.id !== want.id));
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      setDataError("");
      if (helperChat) {
        // open the helper's chat with a thank-you ready to send; the student presses Send
        setDraft({
          nonce: Date.now(),
          chatId: helperChat.id,
          ref: null,
          text: `Thank you ${firstOf(helperChat.with)}! I got "${want.title}" from you ✅ I'm closing my request now.`,
        });
        setActiveChat(helperChat.id);
        setPage("chat");
      }
    } catch (error) {
      setDataError(error.message || "Could not mark this request as received.");
    }
  }

  async function removeAccount() {
    if (!window.confirm("Delete your account and its listings permanently?")) return;
    try {
      await deleteMyAccount();
      setUser(null);
      setItems([]);
      setWants([]);
      setSaved([]);
      setChats([]);
      localStorage.removeItem("needly_user");
    } catch (error) {
      setDataError(error.message || "Could not delete the account.");
    }
  }

  async function toggleSave(id) {
    if (!user?.verified) {
      setVerifyPrompt("save items");
      return;
    }
    const currentlySaved = saved.includes(id);
    try {
      await toggleSavedListing(id, user.id, currentlySaved);
      setSaved((current) =>
        currentlySaved ? current.filter((savedId) => savedId !== id) : [...current, id],
      );
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not update saved listings.");
    }
  }
  function openPost() {
    if (!user?.verified) {
      setVerifyPrompt("post an item");
      return;
    }
    setShowPost(true);
  }
  function goVerify() {
    setVerifyPrompt(null);
    const banner = document.querySelector(".review-banner");
    if (!banner) return;
    banner.scrollIntoView({ behavior: "smooth", block: "start" });
    banner.classList.add("attention");
    window.setTimeout(() => banner.classList.remove("attention"), 2400);
  }
  async function report(item, reason) {
    if (!user?.verified) {
      setVerifyPrompt("report a listing");
      return;
    }
    try {
      await submitReport(item?.id || null, reason, user.id);
      setDataError("");
      alert("Report submitted. Thank you for helping keep Needly safe.");
    } catch (error) {
      setDataError(error.message || "Could not submit the report.");
    }
    setSelected(null);
  }
  async function sendMessage(conversationId, body, ref = null) {
    if (!user?.verified) {
      setVerifyPrompt("send messages");
      return false;
    }
    try {
      await sendChatMessage(conversationId, body, user.id, ref);
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      setDataError("");
      return true;
    } catch (error) {
      setDataError(error.message || "Could not send this message.");
      return false;
    }
  }
  if (!user) return null;
  return (
    <div className={page === "chat" ? "app inChat" : "app"}>
      <Sidebar page={page} setPage={navigate} user={user} open={menuOpen} close={() => setMenuOpen(false)} badges={{ chat: unreadTotal, admin: adminPending }} isAdmin={isAdmin} />
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
      <main>
        {dataError && <div className="empty" role="alert">{dataError}</div>}
        {dataLoading && <div className="empty">Loading the University of Ibadan marketplace…</div>}
        <header>
          <button className="menuBtn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            ☰
            {unreadTotal > 0 && <i className="dot" />}
          </button>
          <div className="mobileLogo">Needly</div>
          <div className={user.verified ? "campus" : "campus pending"}>
            {user.verified ? "✓" : "◷"} {user.university} <span>{user.verified ? "Verified" : "Review pending"}</span>
          </div>
          <button className="bell" aria-label={bellCount ? `Notifications, ${bellCount} new` : "Notifications"} aria-expanded={bellOpen} onClick={() => setBellOpen((v) => !v)}>
            🔔
            {bellCount > 0 && <i className="badge">{bellCount > 9 ? "9+" : bellCount}</i>}
          </button>
          <button className="avatar" onClick={() => setPage("profile")}>
            {user.name.slice(0, 2).toUpperCase()}
          </button>
        </header>
        {bellOpen && (
          <>
            <div className="notifScrim" onClick={() => setBellOpen(false)} />
            <div className="notifPanel" role="dialog" aria-label="Notifications">
              <div className="notifHead">
                <b>Notifications</b>
                {bellCount > 0 && <button onClick={markAllRead}>Mark all read</button>}
              </div>
              {notifications.length ? (
                notifications.map((n) => (
                  <button key={n.id} className="notif unseen" onClick={() => openChat(n.chatId)}>
                    <span className="notifIcon">{n.kind === "message" ? "💬" : n.kind === "response" ? "🙋" : "👀"}</span>
                    <span className="notifText">
                      <b>{n.title}</b>
                      <small>{n.text}</small>
                    </span>
                    <time>{timeLabel(n.at)}</time>
                  </button>
                ))
              ) : (
                <div className="notifEmpty">You're all caught up.</div>
              )}
            </div>
          </>
        )}
        {page === "home" && (
          <Home
            user={user}
            items={items}
            query={query}
            setQuery={setQuery}
            go={setPage}
            open={setSelected}
            openPost={openPost}
            saved={saved}
            toggleSave={toggleSave}
          />
        )}{" "}
        {page === "explore" && (
          <Explore
            items={filtered}
            query={query}
            setQuery={setQuery}
            category={category}
            setCategory={setCategory}
            mode={mode}
            setMode={setMode}
            open={setSelected}
            saved={saved}
            toggleSave={toggleSave}
          />
        )}{" "}
        {page === "matches" && (
          <Matches
            wants={wants}
            items={items}
            userId={user.id}
            chat={startChat}
          />
        )}{" "}
        {page === "want" && (
          <Want
            wants={wants}
            createWant={addWant}
            removeWant={askDelete}
            user={user}
            chat={startWantChat}
            chats={chats}
            openChat={openChat}
            confirmReceived={askReceived}
          />
        )}{" "}
        {page === "chat" && (
          <Chat
            chats={chats}
            sendMessage={sendMessage}
            wants={wants}
            loading={dataLoading}
            activeId={activeChat}
            setActiveId={setActiveChat}
            unreadByChat={unreadByChat}
            items={items}
            draft={draft}
            clearDraft={() => setDraft(null)}
            openItem={setSelected}
            userId={user.id}
            confirmReceived={askReceived}
          />
        )}{" "}
        {page === "admin" && isAdmin && <AdminReview onCount={setAdminPending} />}
        {page === "profile" && (
          <Profile
            user={user}
            saved={saved.length}
            removeAccount={removeAccount}
            logout={() => {
              setUser(null);
              localStorage.removeItem("needly_user");
      localStorage.removeItem("needly_page");
      localStorage.removeItem("needly_chat");
              supabase.auth.signOut();
            }}
          />
        )}
        <button className="fab" aria-label="Post an item" onClick={openPost}>
          ＋
        </button>
      </main>
      {verifyPrompt && (
        <VerifyPrompt
          action={verifyPrompt}
          status={verification.requestStatus}
          checkStatus={verification.checkStatus}
          close={() => setVerifyPrompt(null)}
          verify={goVerify}
        />
      )}
      {showPost && <Post close={() => setShowPost(false)} submit={post} apiError={dataError} />}{" "}
      {closing && (
        <WantCloseDialog
          closing={closing}
          cancel={() => setClosing(null)}
          doDelete={doDeleteWant}
          doReceived={doReceived}
        />
      )}
      {selected && (
        <Item
          item={selected}
          close={() => setSelected(null)}
          chat={startChat}
          saved={saved.includes(selected.id)}
          toggleSave={() => toggleSave(selected.id)}
          report={report}
          removeListing={removeListing}
          mine={Boolean(user) && selected.owner_id === user.id}
          finish={finishListing}
        />
      )}
    </div>
  );
}
function WantCloseDialog({ closing, cancel, doDelete, doReceived }) {
  const { kind, want, helpers } = closing;
  return (
    <div className="overlay top" onClick={cancel}>
      <div className="modal verifyPrompt" role="dialog" aria-modal="true" aria-label="Close request" onClick={(e) => e.stopPropagation()}>
        {kind === "got" ? (
          <>
            <h2>Who gave it to you?</h2>
            <p>“{want.title}” will leave the Want List. You can say thank you to them next.</p>
            <div className="closeChoices">
              {helpers.map((h) => (
                <button key={h.id} className="primary" onClick={() => doReceived(h)}>
                  {h.with}
                </button>
              ))}
              <button onClick={() => doReceived(null)}>Someone else / not on Needly</button>
            </div>
          </>
        ) : (
          <>
            <h2>Delete this request?</h2>
            <p>
              “{want.title}” will be removed. This can't be undone.
              {helpers.length > 0 && ` ${helpers.length === 1 ? helpers[0].with + " has" : helpers.length + " students have"} offered this. If you actually got it, tap “Received” instead.`}
            </p>
            <div className="closeChoices">
              <button className="dangerBtn" onClick={doDelete}>Yes, delete it</button>
            </div>
          </>
        )}
        <button className="closeCancel" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );
}
function VerifyPrompt({ action, status, checkStatus, close, verify }) {
  const [checking, setChecking] = useState(false),
    [note, setNote] = useState("");
  const copy =
    status === "pending"
      ? {
          title: "Your ID is still being reviewed",
          body: `You'll be able to ${action} as soon as your student ID is approved. Verification takes up to 24 hours, and you can browse everything on Needly in the meantime.`,
        }
      : status === "rejected"
        ? {
            title: "Your ID wasn't approved",
            body: `You need an approved student ID to ${action}. Upload a clearer photo of your ID and try again. Reviews take up to 24 hours.`,
            cta: "Resubmit my ID",
          }
        : {
            title: "Verify your student ID first",
            body: `Only verified students can ${action}. This keeps Needly safe from scams. Upload your student ID and we'll review it. Verification takes up to 24 hours.`,
            cta: "Upload my ID",
          };
  async function check() {
    setChecking(true);
    setNote("");
    await checkStatus?.();
    setChecking(false);
    setNote("Still under review (it can take up to 24 hours). We'll unlock this as soon as it's approved.");
  }
  return (
    <div className="overlay top" onClick={close}>
      <div className="modal verifyPrompt" role="dialog" aria-modal="true" aria-label={copy.title} onClick={(e) => e.stopPropagation()}>
        <button className="x" aria-label="Close" onClick={close}>
          ×
        </button>
        <div className="verifyIcon">◷</div>
        <h2>{copy.title}</h2>
        <p>{copy.body}</p>
        {note && <p className="verifyNote">{note}</p>}
        <div className="actions">
          <button onClick={close}>Not now</button>
          {copy.cta && (
            <button className="primary" onClick={verify}>
              {copy.cta}
            </button>
          )}
          {status === "pending" && checkStatus && (
            <button className="primary" onClick={check} disabled={checking}>
              {checking ? "Checking…" : "Check status"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
function budgetLabel(w) {
  if (w.budget === null || w.budget === undefined) return "Open budget";
  if (w.budget === 0) return "Budget FREE";
  return `Budget ₦${w.budget.toLocaleString()}`;
}
function Sidebar({ page, setPage, user, open, close, badges = {}, isAdmin = false }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && close?.();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);
  return (
    <aside className={open ? "open" : ""}>
      <button className="menuClose" aria-label="Close menu" onClick={() => close?.()}>
        ×
      </button>
      <div className="logo">↗ Needly</div>
      <div className={user.verified ? "verify" : "verify pending"}>
        <b>{user.verified ? "✓ Verified student" : "◷ Verification pending"}</b>
        <small>{user.university}</small>
      </div>
      {[
        ["home", "⌂ Home"],
        ["explore", "⌕ Explore"],
        ["matches", "✦ Matches"],
        ["want", "♡ Want List"],
        ["chat", "◌ Chats"],
        ["profile", "○ Profile"],
        ...(isAdmin ? [["admin", "🛡 Admin"]] : []),
      ].map(([p, t]) => (
        <button
          className={page === p ? "nav active" : "nav"}
          onClick={() => {
            setPage(p);
            close?.();
          }}
          key={p}
        >
          {t}
          {badges[p] > 0 && <i className="navBadge">{badges[p] > 99 ? "99+" : badges[p]}</i>}
        </button>
      ))}
      <div className="rule">
        <b>Needly rule</b>
        <p>
          Give, swap or sell things you already own and no longer need. Sales
          must be discounted.
        </p>
      </div>
    </aside>
  );
}
function Search({ query, setQuery, go }) {
  return (
    <div className="search">
      <span>⌕</span>
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && go("explore")}
        placeholder="Search for what you need…"
      />
      <button onClick={() => go("explore")}>Search</button>
    </div>
  );
}
function Home({ user, items, query, setQuery, go, open, openPost, saved, toggleSave }) {
  return (
    <section>
      <div className="hero">
        <div>
          <small>VERIFIED STUDENT COMMUNITY</small>
          <h1>
            Have it.
            <br />
            <em>Need it.</em>
            <br />
            Find each other.
          </h1>
          <p>
            Give, swap or sell what you no longer need — starting with students
            at {user.university}.
          </p>
          <button className="primary" onClick={openPost}>
            ＋ Post an item
          </button>
        </div>
        <div className="orb">✦</div>
      </div>
      <Search query={query} setQuery={setQuery} go={go} />
      <div className="quick">
        <button onClick={() => go("explore")}>Free first</button>
        <button onClick={() => go("explore")}>Under ₦5,000</button>
        <button onClick={() => go("want")}>What students need</button>
      </div>
      <div className="cats">
        {CATS.map((c) => (
          <button key={c} onClick={() => go("explore")}>
            {c}
          </button>
        ))}
      </div>
      <div className="head">
        <div>
          <small>JUST POSTED</small>
          <h2>Recommended near you</h2>
        </div>
        <button onClick={() => go("explore")}>View all →</button>
      </div>
      <div className="grid">
        {items.slice(0, 4).map((x) => (
          <Card key={x.id} x={x} open={open} saved={saved.includes(x.id)} toggleSave={toggleSave} />
        ))}
      </div>
    </section>
  );
}
function Explore({
  items,
  query,
  setQuery,
  category,
  setCategory,
  mode,
  setMode,
  open,
  saved,
  toggleSave,
}) {
  return (
    <section>
      <div className="title">
        <div>
          <small>DISCOVER</small>
          <h1>Explore</h1>
          <p>Items from verified students. Your university is prioritised.</p>
        </div>
      </div>
      <Search query={query} setQuery={setQuery} go={() => {}} />
      <div className="filters">
        <div>
          {["All", "Give", "Swap", "Sell"].map((m) => (
            <button
              className={mode === m ? "selected" : ""}
              onClick={() => setMode(m)}
              key={m}
            >
              {m}
            </button>
          ))}
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          {CATS.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      <div className="grid">
        {items.map((x) => (
          <Card
            key={x.id}
            x={x}
            open={open}
            saved={saved.includes(x.id)}
            toggleSave={toggleSave}
          />
        ))}
      </div>
      {!items.length && (
        <div className="empty">
          No items found. Try another search or post a Want List request.
        </div>
      )}
    </section>
  );
}
function Card({ x, open, saved, toggleSave }) {
  return (
    <article className="card" onClick={() => open(x)}>
      <div className="pic">
        {x.photos?.[0] ? (
          <img src={x.photos[0]} />
        ) : (
          <span>
            {x.mode === "Give" ? "🎁" : x.mode === "Swap" ? "🔄" : "💰"}
          </span>
        )}
        <button
          onClick={(e) => {
            e.stopPropagation();
            toggleSave?.(x.id);
          }}
        >
          {saved ? "♥" : "♡"}
        </button>
      </div>
      <div className="body">
        <div className="row">
          <label className={x.mode.toLowerCase()}>{x.mode}</label>
          <small>{time(x.created_at)}</small>
        </div>
        <h3>{x.title}</h3>
        <p>
          {x.mode === "Give"
            ? "FREE"
            : x.mode === "Swap"
              ? "SWAP"
              : `₦${x.price?.toLocaleString()}`}{" "}
          · {x.university}
        </p>
        <b>✓ Verified student</b>
      </div>
    </article>
  );
}
function itemMatchScore(want, item) {
  if (want.university !== item.university) return 0;
  if (want.budget !== null && want.budget !== undefined && item.mode === "Sell" && item.price > want.budget) return 0;
  const stopWords = new Set(["and", "for", "the", "with", "need", "want", "one"]);
  const words = (value) =>
    new Set(
      value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .split(" ")
        .filter((word) => word.length > 2 && !stopWords.has(word)),
    );
  const wantedWords = words(want.title);
  const listingWords = words(
    `${item.title} ${item.description} ${item.category} ${item.mode === "Swap" ? item.want : ""}`,
  );
  return [...wantedWords].filter((word) => listingWords.has(word)).length;
}
function Matches({ wants, items, userId, chat }) {
  return (
    <section>
      <div className="title">
        <div>
          <small>NEEDLY MATCH</small>
          <h1>Matches</h1>
          <p>Connect needs with items. Same-university matches come first.</p>
        </div>
      </div>
      {wants.length ? (
        <div className="requestList">
          {wants.map((w) => (
            <article className="request" key={w.id}>
              <span>{w.owner_id === userId ? "YOUR WANT" : `${w.owner} WANTS`}</span>
              <h3>{w.title}</h3>
              <p>
                {w.university} ·{" "}
                {budgetLabel(w)}
              </p>
              {items
                .map((item) => ({ item, score: itemMatchScore(w, item) }))
                .filter((match) => match.score > 0)
                .sort((left, right) => right.score - left.score)
                .slice(0, 2)
                .map(({ item }) => (
                  <button
                    className="matchRow"
                    key={item.id}
                    onClick={() => chat(item)}
                  >
                    ↗ {item.title} · {item.mode}
                  </button>
                ))}
              {!items.some((item) => itemMatchScore(w, item) > 0) && (
                <small>No close matches yet.</small>
              )}
            </article>
          ))}
        </div>
      ) : (
        <div className="empty">
          Post something you need in your Want List and matching will appear
          here.
        </div>
      )}
    </section>
  );
}
function Want({ wants, createWant, removeWant, user, chat, chats = [], openChat, confirmReceived }) {
  const [t, setT] = useState(""),
    [b, setB] = useState("");
  return (
    <section>
      <div className="title">
        <div>
          <small>WANT LIST</small>
          <h1>What students need</h1>
          <p>
            Describe what you need. Someone who has it can tap “I have this”.
          </p>
        </div>
      </div>
      <div className="wantForm">
        <input
          value={t}
          onChange={(e) => setT(e.target.value)}
          placeholder="e.g. MTH103 calculator"
        />
        <input
          type="number"
          min="0"
          inputMode="numeric"
          value={b}
          onChange={(e) => setB(e.target.value)}
          placeholder="Budget ₦ (optional, 0 = free)"
        />
        <button
          className="primary"
          onClick={async () => {
            if (!t) return;
            if (await createWant({ title: t.trim(), budget: b.trim() === "" ? null : Math.max(0, Math.round(+b) || 0) })) {
              setT("");
              setB("");
            }
          }}
        >
          Post request
        </button>
      </div>
      <div className="requestList">
        {wants.map((w) => (
          <article className="request" key={w.id}>
            <span>WANTED</span>
            <h3>{w.title}</h3>
            <p>
              📍 {w.university} ·{" "}
              {budgetLabel(w)}
            </p>
            {w.owner_id === user.id ? (
              (() => {
                const replies = chats.filter((c) => repliedTo(c, w.id));
                return (
                  <>
                    <p className={replies.length ? "wantStatus replied" : "wantStatus"}>
                      {replies.length === 0
                        ? "⏳ Waiting for replies…"
                        : replies.length === 1
                          ? `🙋 ${replies[0].with} has this`
                          : `🙋 ${replies.length} students have this`}
                    </p>
                    {replies.length > 0 && (
                      <div className="wantActions">
                        <button onClick={() => openChat(replies.length === 1 ? replies[0].id : null)}>
                          {replies.length === 1 ? "Open chat" : "View replies"}
                        </button>
                        <button className="primary" onClick={() => confirmReceived(w.id)}>✓ Received</button>
                      </div>
                    )}
                    <button className="linkDanger" onClick={() => removeWant(w.id)}>Delete request</button>
                  </>
                );
              })()
            ) : (
              (() => {
                const mine = chats.find((c) => iRepliedTo(c, w.id));
                return mine ? (
                  <>
                    <p className="wantStatus replied">✓ You offered this</p>
                    <button onClick={() => openChat(mine.id)}>Open chat</button>
                  </>
                ) : (
                  <button className="primary" onClick={() => chat(w)}>I have this</button>
                );
              })()
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
function Chat({ chats, sendMessage, wants = [], loading, activeId, setActiveId, unreadByChat = {}, confirmReceived, items = [], openItem, userId, draft = null, clearDraft }) {
  const [text, setText] = useState("");
  const [pendingRef, setPendingRef] = useState(null);
  const msgsRef = useRef(null);
  const c = chats.find((x) => x.id === activeId) || null;
  // always show the newest message when a thread opens or a message arrives
  useEffect(() => {
    const el = msgsRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [c?.id, c?.messages.length]);
  // a different chat starts clean; a fresh draft (from "I have this" / "Chat with student") fills the box
  useEffect(() => {
    setText("");
    setPendingRef(null);
  }, [c?.id]);
  useEffect(() => {
    if (draft && c && draft.chatId === c.id) {
      setText(draft.text);
      setPendingRef(draft.ref);
      clearDraft?.();
    }
  }, [draft?.nonce, c?.id]);
  // chats nobody has written in yet stay hidden until the first message is sent
  const shown = chats.filter((x) => x.messages.length > 0 || x.id === activeId);
  if (!shown.length)
    return (
      <section>
        <div className="empty">
          No chats yet. Open an item and tap “Chat with student”, or tap “I have this” on the Want List.
        </div>
      </section>
    );
  // the quoted card above a message: the listing or want it is about
  function quoteCard(m) {
    const r = m.ref;
    if (!r) return null;
    if (r.kind === "listing") {
      const it = items.find((x) => x.id === r.id);
      return (
        <div className="quote" key="q">
          <small>📦 Item</small>
          <b>{r.title}</b>
          {it && openItem && (
            <button className="quoteLink" onClick={() => openItem(it)}>View item</button>
          )}
          {!it && !loading && <span className="quoteState">No longer available</span>}
        </div>
      );
    }
    const w = wants.find((x) => x.id === r.id);
    const closed = !loading && !w;
    return (
      <div className={"quote want" + (closed ? " closed" : "")} key="q">
        <small>🙋 Want</small>
        <b>{r.title}</b>
        {closed && <span className="quoteState">✓ Closed</span>}
        {w && w.owner_id === userId && m.from === "them" && (
          <button className="quoteAction" onClick={() => confirmReceived(w.id)}>✓ Received</button>
        )}
        {w && w.owner_id !== userId && m.from === "me" && (
          <span className="quoteState">Waiting for {c.with} to confirm</span>
        )}
      </div>
    );
  }
  async function send() {
    const body = text.trim();
    if (!body || !c) return;
    if (await sendMessage(c.id, body, pendingRef)) {
      setText("");
      setPendingRef(null);
    }
  }
  return (
    <section className={c ? "chatPage threadOpen" : "chatPage"}>
      <div className="title">
        <div>
          <small>MESSAGES</small>
          <h1>Chats</h1>
          <p>One chat per student. Report anything suspicious.</p>
        </div>
      </div>
      <div className={c ? "chatLayout threadOpen" : "chatLayout"}>
        <div className="chatList" role="list">
          {shown.map((x) => {
            const last = x.messages[x.messages.length - 1];
            const unread = unreadByChat[x.id] || 0;
            return (
              <button
                key={x.id}
                role="listitem"
                className={"chatRow" + (x.id === activeId ? " active" : "") + (unread ? " unread" : "")}
                onClick={() => setActiveId(x.id)}
              >
                <span className="avatar">{initials(x.with)}</span>
                <span className="chatRowText">
                  <b>{x.with}</b>
                  <small className="chatRowPreview">
                    {last ? `${last.from === "me" ? "You: " : ""}${last.text}` : "No messages yet"}
                  </small>
                </span>
                <span className="chatRowMeta">
                  <time>{timeLabel(last ? last.at : x.createdAt)}</time>
                  {unread > 0 && <i className="navBadge inline">{unread > 99 ? "99+" : unread}</i>}
                </span>
              </button>
            );
          })}
        </div>
        {c ? (
          <div className="chat">
            <div className="chathead">
              <button className="chatBack" aria-label="Back to all chats" onClick={() => setActiveId(null)}>
                ←
              </button>
              <span className="avatar">{initials(c.with)}</span>
              <div>
                <b>{c.with}</b>
                <small>✓ Verified student</small>
              </div>
            </div>
            <div className="msgs" ref={msgsRef}>
              {c.messages.length === 0 && <div className="msgsEmpty">No messages yet. Say hi 👋</div>}
              {c.messages.map((m, i) => {
                const prev = c.messages[i - 1];
                const newDay = !prev || dayKey(prev.at) !== dayKey(m.at);
                return (
                  <React.Fragment key={m.id}>
                    {newDay && <div className="dayLabel"><span>{dayLabel(m.at)}</span></div>}
                    <div className={m.from === "me" ? "me" : "them"}>
                      {quoteCard(m)}
                      {m.text}
                      <time className="msgTime">{clockLabel(m.at)}</time>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
            <div className="safety">
              ⚠ Never share passwords, verification codes or sensitive information.
            </div>
            {pendingRef && (
              <div className="draftQuote">
                <div className={"quote" + (pendingRef.kind === "want" ? " want" : "")}>
                  <small>{pendingRef.kind === "want" ? "🙋 Want" : "📦 Item"}</small>
                  <b>{pendingRef.title}</b>
                </div>
                <button className="draftX" aria-label="Remove the card from this message" onClick={() => setPendingRef(null)}>×</button>
              </div>
            )}
            <div className="compose">
              <textarea
                rows={pendingRef ? 3 : 1}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Message…"
                maxLength={2000}
              />
              <button onClick={send}>Send</button>
            </div>
          </div>
        ) : (
          <div className="chatPlaceholder">Choose a conversation to start talking.</div>
        )}
      </div>
    </section>
  );
}
function Profile({ user, saved, logout, removeAccount }) {
  return (
    <section>
      <div className="title">
        <div>
          <small>ACCOUNT</small>
          <h1>Your profile</h1>
        </div>
      </div>
      <div className="profile">
        <div className="panel">
          <div className="bigavatar">{user.name.slice(0, 2).toUpperCase()}</div>
          <h2>{user.name}</h2>
          <p>{user.university}</p>
          <b className={user.verified ? "verified" : "verified pending"}>{user.verified ? "✓ Student verified" : "◷ Verification pending"}</b>
          <div className="stats">
            <span>
              <b>0</b> Given
            </span>
            <span>
              <b>0</b> Swapped
            </span>
            <span>
              <b>{saved}</b> Saved
            </span>
          </div>
          <button className="logout" onClick={logout}>
            Sign out
          </button>
          <button className="deleteAccount" onClick={removeAccount}>Delete account</button>
        </div>
        <div className="panel left">
          <h2>Needly rules</h2>
          <p>✓ Only verified university students</p>
          <p>📸 Listings must use real item photos</p>
          <p>🎁 Give, 🔄 Swap or 💰 Sell</p>
          <p>
            💰 Sell only things you already own and no longer need, at a
            discount
          </p>
          <p>🚨 Report suspicious users or listings</p>
          <p>◉ No block system</p>
        </div>
      </div>
    </section>
  );
}
function Item({ item, close, chat, saved, toggleSave, report, removeListing, mine = false, finish }) {
  const [r, setR] = useState(false),
    [reason, setReason] = useState("");
  return (
    <div className="overlay">
      <div className="modal">
        <button className="x" onClick={close}>
          ×
        </button>
        <small>ITEM DETAILS</small>
        <h2>{item.title}</h2>
        <div className="largepic">
          {item.photos?.[0] ? (
            <img src={item.photos[0]} />
          ) : (
            <span>
              {item.mode === "Give" ? "🎁" : item.mode === "Swap" ? "🔄" : "💰"}
            </span>
          )}
        </div>
        <div className="row">
          <label className={item.mode.toLowerCase()}>{item.mode}</label>
          {!mine && (
            <button className="saveBtn" onClick={toggleSave}>
              {saved ? "♥ Saved" : "♡ Save"}
            </button>
          )}
        </div>
        <h3>
          {item.mode === "Give"
            ? "FREE"
            : item.mode === "Swap"
              ? "SWAP"
              : `₦${item.price.toLocaleString()}`}
        </h3>
        {item.mode === "Sell" && (
          <p className="discount">
            Original ₦{item.original_price.toLocaleString()} · discounted price
          </p>
        )}
        <p>{item.description}</p>
        {item.mode === "Swap" && (
          <p>
            🔄 <b>Wants:</b> {item.want}
          </p>
        )}
        <p>📍 {item.university} · ✓ Verified student</p>
        <div className="actions">
          <button onClick={close}>Close</button>
          {mine ? (
            <button className="primary" onClick={() => finish?.(item)}>
              {item.mode === "Give" ? "✓ Mark as given" : item.mode === "Swap" ? "✓ Mark as swapped" : "✓ Mark as sold"}
            </button>
          ) : (
            <button className="primary" onClick={() => chat(item)}>
              Chat with student
            </button>
          )}
        </div>
        {mine && removeListing && (
          <button className="linkDanger" onClick={() => removeListing(item.id)}>Delete listing</button>
        )}
        {!mine && (
          <button className="reportFull" onClick={() => setR(true)}>
            🚨 Report listing
          </button>
        )}
        {r && (
          <div className="reportBox">
            <b>Why are you reporting this?</b>
            {[
              "Scam or suspicious activity",
              "Fake or misleading listing",
              "Commercial selling",
              "Harassment",
              "Impersonation",
              "Other",
            ].map((x) => (
              <button
                key={x}
                onClick={() => {
                  setReason(x);
                  report(item, x);
                }}
              >
                {x}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
function Post({ close, submit, apiError }) {
  const [mode, setMode] = useState("Give"),
    [name, setName] = useState(""),
    [desc, setDesc] = useState(""),
    [cat, setCat] = useState("Education"),
    [price, setPrice] = useState(""),
    [orig, setOrig] = useState(""),
    [want, setWant] = useState(""),
    [photos, setPhotos] = useState([]),
    [saving, setSaving] = useState(false),
    [err, setErr] = useState("");
  async function go() {
    if (!name || !photos.length) {
      setErr("Item name and at least one real photo are required.");
      return;
    }
    if (mode === "Swap" && !want) {
      setErr("Tell students what you want in exchange.");
      return;
    }
    if (mode === "Sell" && (!price || !orig || +price >= +orig)) {
      setErr(
        "Sell listings must have a discounted price lower than the original price.",
      );
      return;
    }
    setSaving(true);
    const succeeded = await submit({
      title: name,
      mode,
      price: +price || 0,
      original_price: +orig || 0,
      category: cat,
      description: desc,
      photos,
      university: "",
      want: mode === "Swap" ? want : "Someone who needs it",
      status: "active",
    });
    setSaving(false);
    if (!succeeded) setErr("The listing was not saved. Check the error and try again.");
  }
  function files(e) {
    const a = [...e.target.files];
    const acceptedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (photos.length + a.length > 5) {
      setErr("Choose no more than five photos.");
      e.target.value = "";
      return;
    }
    if (a.some((file) => !acceptedTypes.includes(file.type))) {
      setErr("Use JPG, PNG, or WebP photos.");
      e.target.value = "";
      return;
    }
    if (a.some((file) => file.size > 5 * 1024 * 1024)) {
      setErr("Each photo must be 5 MB or smaller.");
      e.target.value = "";
      return;
    }
    setErr("");
    a.forEach((f) => {
      const r = new FileReader();
      r.onload = () => setPhotos((p) => [...p, r.result].slice(0, 5));
      r.readAsDataURL(f);
    });
  }
  return (
    <div className="overlay">
      <div className="modal postModal">
        <button className="x" onClick={close}>
          ×
        </button>
        <div className="postContent">
        <small>CREATE LISTING</small>
        <h2>Pass it on.</h2>
        <p>List something you already own and no longer need.</p>
        <div className="choices">
          {["Give", "Swap", "Sell"].map((m) => (
            <button
              className={mode === m ? "chosen" : ""}
              onClick={() => setMode(m)}
              key={m}
            >
              {m === "Give" ? "🎁" : m === "Swap" ? "🔄" : "💰"}
              <b>{m}</b>
            </button>
          ))}
        </div>
        <label>
          REAL ITEM PHOTOS
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={files} />
          <small>Required · up to 5 photos</small>
        </label>
        {photos.length > 0 && (
          <div className="thumbs">
            {photos.map((photo, index) => (
              <div className="photoThumb" key={`${index}-${photo.length}`}>
                <img src={photo} alt={`Listing photo ${index + 1}`} />
                <button
                  type="button"
                  className="removePhoto"
                  aria-label={`Remove photo ${index + 1}`}
                  title={`Remove photo ${index + 1}`}
                  onClick={() => setPhotos((current) => current.filter((_, photoIndex) => photoIndex !== index))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}
        <label>
          ITEM NAME
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Scientific calculator"
          />
        </label>
        <label>
          DESCRIPTION
          <textarea value={desc} onChange={(e) => setDesc(e.target.value)} />
        </label>
        <label>
          CATEGORY
          <select value={cat} onChange={(e) => setCat(e.target.value)}>
            {CATS.slice(1).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        {mode === "Swap" && (
          <label>
            WHAT DO YOU WANT IN EXCHANGE?
            <input
              value={want}
              onChange={(e) => setWant(e.target.value)}
              placeholder="e.g. Backpack, books, or open to offers"
            />
          </label>
        )}
        {mode === "Sell" && (
          <div className="two">
            <label>
              ORIGINAL PRICE
              <input
                type="number"
                value={orig}
                onChange={(e) => setOrig(e.target.value)}
              />
            </label>
            <label>
              DISCOUNTED PRICE
              <input
                type="number"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
          </div>
        )}
        {(err || apiError) && <div className="error">{err || apiError}</div>}
        </div>
        <div className="actions">
          <button className="primary" onClick={go} disabled={saving}>
            {saving ? "Publishing…" : "Publish listing"}
          </button>
          <button onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}
function time(d) {
  const m = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  return m < 1
    ? "just now"
    : m < 60
      ? `${m}m ago`
      : m < 1440
        ? `${Math.floor(m / 60)}h ago`
        : `${Math.floor(m / 1440)}d ago`;
}
createRoot(document.getElementById("root")).render(
  <AuthGate>
    <App />
  </AuthGate>,
);
