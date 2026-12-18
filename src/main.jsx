import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { supabase } from "./supabase";
import AuthGate from "./AuthGate";
import {
  createListing,
  createWant,
  fetchMarketplace,
  sendChatMessage,
  startListingConversation,
  startWantConversation,
  submitReport,
  toggleSavedListing,
  deleteListing,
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
  localStorage.setItem(k, JSON.stringify(v));
}
function App() {
  const [user, setUser] = useState(() => load("needly_user", null)),
    [items, setItems] = useState([]),
    [wants, setWants] = useState([]),
    [saved, setSaved] = useState([]),
    [chats, setChats] = useState([]),
    [page, setPage] = useState("home"),
    [selected, setSelected] = useState(null),
    [showPost, setShowPost] = useState(false),
    [dataLoading, setDataLoading] = useState(true),
    [dataError, setDataError] = useState(""),
    [query, setQuery] = useState(""),
    [category, setCategory] = useState("All"),
    [mode, setMode] = useState("All"),
    [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => save("needly_user", user), [user]);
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
    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [user?.id]);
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
      setDataError("Student verification is required before posting or collecting items.");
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
      setDataError("Student verification is required before starting a chat.");
      return;
    }
    try {
      await startListingConversation(item, user);
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      setSelected(null);
      setPage("chat");
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not start this conversation.");
    }
  }
  async function startWantChat(want) {
    if (!user?.verified) {
      setDataError("Student verification is required before responding to a want.");
      return;
    }
    try {
      await startWantConversation(want, user);
      const data = await fetchMarketplace(user.id);
      setChats(data.chats);
      setPage("chat");
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not respond to this request.");
    }
  }
  async function addWant(data) {
    if (!user?.verified) {
      setDataError("Student verification is required before posting a want.");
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

  async function removeWant(id) {
    if (!user?.verified) return;
    try {
      await deleteWant(id, user.id);
      setWants((current) => current.filter((want) => want.id !== id));
      setDataError("");
    } catch (error) {
      setDataError(error.message || "Could not delete the request.");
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
      setDataError("Student verification is required before saving listings.");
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
  async function report(item, reason) {
    try {
      await submitReport(item?.id || null, reason, user.id);
      setDataError("");
      alert("Report submitted. Thank you for helping keep Needly safe.");
    } catch (error) {
      setDataError(error.message || "Could not submit the report.");
    }
    setSelected(null);
  }
  async function sendMessage(conversationId, body) {
    try {
      await sendChatMessage(conversationId, body, user.id);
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
    <div className="app">
      <Sidebar page={page} setPage={setPage} user={user} open={menuOpen} close={() => setMenuOpen(false)} />
      {menuOpen && <div className="scrim" onClick={() => setMenuOpen(false)} />}
      <main>
        {dataError && <div className="empty" role="alert">{dataError}</div>}
        {dataLoading && <div className="empty">Loading the University of Ibadan marketplace…</div>}
        <header>
          <button className="menuBtn" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            ☰
          </button>
          <div className="mobileLogo">Needly</div>
          <div className="campus">
            {user.verified ? "✓" : "◷"} {user.university} <span>{user.verified ? "Verified" : "Review pending"}</span>
          </div>
          <button className="avatar" onClick={() => setPage("profile")}>
            {user.name.slice(0, 2).toUpperCase()}
          </button>
        </header>
        {page === "home" && (
          <Home
            user={user}
            items={items}
            query={query}
            setQuery={setQuery}
            go={setPage}
            open={setSelected}
            setShowPost={setShowPost}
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
            removeWant={removeWant}
            user={user}
            chat={startWantChat}
          />
        )}{" "}
        {page === "chat" && <Chat chats={chats} sendMessage={sendMessage} />} {" "}
        {page === "profile" && (
          <Profile
            user={user}
            saved={saved.length}
            removeAccount={removeAccount}
            logout={() => {
              setUser(null);
              localStorage.removeItem("needly_user");
              supabase.auth.signOut();
            }}
          />
        )}
        {user?.verified && (
          <button className="fab" onClick={() => setShowPost(true)}>
            ＋
          </button>
        )}
      </main>
      {showPost && <Post close={() => setShowPost(false)} submit={post} apiError={dataError} />}{" "}
      {selected && (
        <Item
          item={selected}
          close={() => setSelected(null)}
          chat={startChat}
          saved={saved.includes(selected.id)}
          toggleSave={() => toggleSave(selected.id)}
          report={report}
          removeListing={removeListing}
        />
      )}
    </div>
  );
}
function Sidebar({ page, setPage, user, open, close }) {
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
      <div className="verify">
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
function Home({ user, items, query, setQuery, go, open, setShowPost }) {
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
          <button className="primary" onClick={() => user.verified ? setShowPost(true) : alert("Student verification is required before posting an item.")}>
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
          <Card key={x.id} x={x} open={open} />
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
  if (want.budget && item.mode === "Sell" && item.price > want.budget) return 0;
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
                {w.budget
                  ? `Budget ₦${w.budget.toLocaleString()}`
                  : "Open budget"}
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
function Want({ wants, createWant, removeWant, user, chat }) {
  const [t, setT] = useState(""),
    [b, setB] = useState("");
  return (
    <section>
      <div className="title">
        <div>
          <small>WANT LIST</small>
          <h1>What students need</h1>
          <p>
            Describe what you need. Someone who has it can say “I have one”.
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
          value={b}
          onChange={(e) => setB(e.target.value)}
          placeholder="Budget (optional)"
        />
        <button
          className="primary"
          onClick={async () => {
            if (!t) return;
            if (await createWant({ title: t.trim(), budget: +b || 0 })) {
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
              {w.budget
                ? `Budget ₦${w.budget.toLocaleString()}`
                : "Open budget"}
            </p>
            {w.owner_id === user.id ? (
              <button className="removeWant" onClick={() => removeWant(w.id)}>Delete request</button>
            ) : (
              <button onClick={() => chat(w)}>I have one</button>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
function Chat({ chats, sendMessage }) {
  const [cid, setCid] = useState(chats[0]?.id),
    [text, setText] = useState("");
  const c = chats.find((x) => x.id === cid) || chats[0];
  if (!c)
    return (
      <section>
        <div className="empty">
          No chats yet. Open an item and tap “Chat with student”.
        </div>
      </section>
    );
  async function send() {
    const body = text.trim();
    if (!body) return;
    if (await sendMessage(c.id, body)) setText("");
  }
  return (
    <section>
      <div className="title">
        <div>
          <small>MESSAGES</small>
          <h1>Chat</h1>
          <p>Talk directly about the item. Report anything suspicious.</p>
        </div>
      </div>
      <div className="chat">
        <div className="chathead">
          <span className="avatar">ST</span>
          <div>
            <b>{c.with}</b>
            <small>✓ Verified student · {c.itemTitle}</small>
          </div>
        </div>
        <div className="msgs">
          {c.messages.map((m, i) => (
            <div className={m.from === "me" ? "me" : "them"} key={i}>
              {m.text}
            </div>
          ))}
        </div>
        <div className="safety">
          ⚠ Never share passwords, verification codes or sensitive information.
        </div>
        <div className="compose">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && send()}
            placeholder="Message…"
          />
          <button onClick={send}>Send</button>
        </div>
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
          <b className="verified">{user.verified ? "✓ Student verified" : "◷ Verification pending"}</b>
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
function Item({ item, close, chat, saved, toggleSave, report, removeListing }) {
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
          <button className="saveBtn" onClick={toggleSave}>
            {saved ? "♥ Saved" : "♡ Save"}
          </button>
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
          <button className="primary" onClick={() => chat(item)}>
            Chat with student
          </button>
        </div>
        {removeListing && item.owner_id && item.owner_id === JSON.parse(localStorage.getItem("needly_user") || "{}").id && (
          <button className="deleteListing" onClick={() => removeListing(item.id)}>Delete listing</button>
        )}
        <button className="reportFull" onClick={() => setR(true)}>
          🚨 Report listing
        </button>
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
