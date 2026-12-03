"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { addDoc, collection, serverTimestamp } from "firebase/firestore";
import { db } from "@/lib/firebase";

// Must match the topic list in giggre_app/firestore.rules (contact_messages).
const topics = ["General question", "Bug report", "Partnership", "Press", "Other"];

// Same limits as the Firestore rule.
const NAME_MAX = 100;
const EMAIL_MAX = 200;
const MESSAGE_MIN = 10;
const MESSAGE_MAX = 2000;
// A person needs more than this to fill the form; bots usually don't wait.
const MIN_FILL_MS = 3000;

export default function ContactForm() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [topic, setTopic] = useState(topics[0]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Spam checks: a hidden field only bots fill in, and the time the form
  // appeared. A tripped check shows "sent" without saving anything.
  const [website, setWebsite] = useState("");
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;

    setError(null);
    if (website.trim() !== "" || Date.now() - shownAt.current < MIN_FILL_MS) {
      setSent(true);
      return;
    }
    if (message.trim().length < MESSAGE_MIN) {
      setError(`Please write a little more — at least ${MESSAGE_MIN} characters.`);
      return;
    }

    setLoading(true);
    try {
      await addDoc(collection(db, "contact_messages"), {
        name: name.trim(),
        email: email.trim(),
        topic,
        message: message.trim(),
        submittedAt: serverTimestamp(),
        source: "web",
      });
      setSent(true);
    } catch {
      setError("Something went wrong sending your message. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    return (
      <div className="mt-8 rounded-2xl border border-hairline bg-paper p-6 text-sm text-muted">
        <p className="font-[var(--font-display)] text-lg font-semibold text-ink">
          Message sent.
        </p>
        <p className="mt-2">
          Thanks for reaching out — we read every message and usually reply within a couple of
          business days.
        </p>
        <Link
          href="/"
          className="mt-5 inline-flex rounded-full border border-hairline px-6 py-3 text-sm font-medium text-ink transition-colors hover:bg-mist"
        >
          Back home
        </Link>
      </div>
    );
  }

  return (
    <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label htmlFor="name" className="text-sm font-medium text-ink">
            Name
          </label>
          <input
            id="name"
            type="text"
            required
            maxLength={NAME_MAX}
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your name"
            className="mt-2 w-full rounded-xl border border-hairline bg-paper px-4 py-3 text-sm text-ink outline-none placeholder:text-muted focus:border-ink"
          />
        </div>

        <div>
          <label htmlFor="email" className="text-sm font-medium text-ink">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            maxLength={EMAIL_MAX}
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="mt-2 w-full rounded-xl border border-hairline bg-paper px-4 py-3 text-sm text-ink outline-none placeholder:text-muted focus:border-ink"
          />
        </div>
      </div>

      <div>
        <label htmlFor="topic" className="text-sm font-medium text-ink">
          What&apos;s this about?
        </label>
        <select
          id="topic"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          className="mt-2 w-full rounded-xl border border-hairline bg-paper px-4 py-3 text-sm text-ink outline-none focus:border-ink"
        >
          {topics.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="message" className="text-sm font-medium text-ink">
          Message
        </label>
        <textarea
          id="message"
          required
          rows={5}
          minLength={MESSAGE_MIN}
          maxLength={MESSAGE_MAX}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="How can we help?"
          className="mt-2 w-full rounded-xl border border-hairline bg-paper px-4 py-3 text-sm text-ink outline-none placeholder:text-muted focus:border-ink"
        />
      </div>

      {/* Honeypot: hidden from people and screen readers; bots fill it in. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="website">Website</label>
        <input
          id="website"
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>

      <p className="text-xs text-muted">
        {message.length}/{MESSAGE_MAX}
      </p>

      {error && <p className="text-sm" style={{ color: "var(--danger-text)" }}>{error}</p>}

      <button
        type="submit"
        disabled={loading}
        className="rounded-full bg-ink px-6 py-3 text-sm font-medium text-paper transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
      >
        {loading ? "Sending…" : "Send message"}
      </button>
    </form>
  );
}
