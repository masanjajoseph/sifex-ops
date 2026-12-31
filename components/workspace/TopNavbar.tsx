"use client";
import {RecycleBin} from './Recycle';

import {NotificationBell} from './NotificationBell';
import Link from 'next/link';
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  Search,
  ChevronDown,
  LogOut,
  Settings,
  User,
  Loader2,
  X,
} from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { ThemeToggle } from "@/components/ThemeToggle";
import { AVATAR_UPDATED_EVENT, UserAvatar } from "@/components/ui/UserAvatar";

interface SearchResult {
  id: string;
  entityType: string;
  entityId: string;
  entityNumber: string;
  label: string;
  description?: string | null;
  status?: string | null;
  url: string;
}

const RESULT_LIMIT = 8;
const CACHE_LIMIT = 50;

export function TopNavbar() {
  const router = useRouter();
  const { data: session } = useSession();
  const [profileOpen, setProfileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  // Instant navbar refresh when the user uploads a new profile picture.
  const [avatarOverride, setAvatarOverride] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const onAvatarUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ avatar: string | null }>).detail;
      setAvatarOverride(detail?.avatar ?? null);
    };
    window.addEventListener(AVATAR_UPDATED_EVENT, onAvatarUpdated);
    return () => window.removeEventListener(AVATAR_UPDATED_EVENT, onAvatarUpdated);
  }, []);

  useEffect(() => {
    // Once the session carries the refreshed avatar, rely on it as the source of truth.
    setAvatarOverride(undefined);
  }, [session?.user?.image]);

  const avatar = avatarOverride !== undefined ? avatarOverride : (session?.user?.image ?? null);

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const cacheRef = useRef(new Map<string, SearchResult[]>());

  // Real-time search: debounced, cancellable and cached per query.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearchOpen(false);
      setSearching(false);
      return;
    }

    const key = trimmed.toLowerCase();
    const cached = cacheRef.current.get(key);
    if (cached) {
      setResults(cached);
      setSearchOpen(true);
      setSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      setSearching(true);

      try {
        const params = new URLSearchParams({ q: trimmed, limit: String(RESULT_LIMIT) });
        const res = await fetch(`/api/search?${params}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!res.ok) throw new Error("Search failed");
        const json = await res.json();
        const rows: SearchResult[] = Array.isArray(json.results) ? json.results : [];

        const cache = cacheRef.current;
        cache.set(key, rows);
        if (cache.size > CACHE_LIMIT) {
          const oldest = cache.keys().next().value;
          if (oldest) cache.delete(oldest);
        }

        if (!controller.signal.aborted) {
          setResults(rows);
          setSearchOpen(true);
        }
      } catch {
        if (!controller.signal.aborted) {
          setResults([]);
          setSearchOpen(true);
        }
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    return () => requestRef.current?.abort();
  }, []);

  useEffect(() => {
    const onMouseDown = (event: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(event.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        inputRef.current?.focus();
        setSearchOpen(true);
      }
      if (event.key === "Escape") setSearchOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const openResult = (result: SearchResult) => {
    setSearchOpen(false);
    inputRef.current?.blur();
    router.push(result.url);
  };

  return (
    <header className="h-14 flex items-center gap-3 px-4 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shrink-0 z-30">
      <Logo href="/workspace" size="md" container />

      <div ref={searchBoxRef} className="relative flex-1 max-w-md mx-4 hidden sm:block">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="Search shipments, customers…"
            className="w-full pl-9 pr-16 py-1.5 text-sm rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => { if (query.trim().length >= 2) setSearchOpen(true); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && results.length > 0) {
                e.preventDefault();
                openResult(results[0]);
              }
            }}
            aria-label="Search shipments, customers and shipments"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
            {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />}
            {query && (
              <button
                type="button"
                onClick={() => { setQuery(""); inputRef.current?.focus(); }}
                className="p-0.5 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            {!query && (
              <kbd className="hidden md:inline-flex items-center px-1.5 py-0.5 text-xs text-gray-400 border border-gray-200 dark:border-gray-700 rounded">
                ⌘K
              </kbd>
            )}
          </div>
        </div>

        {searchOpen && query.trim().length >= 2 && (
          <div className="absolute left-0 right-0 top-full mt-2 max-h-80 overflow-y-auto rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-lg z-50">
            {results.length === 0 ? (
              <p className="px-4 py-5 text-center text-sm text-gray-500 dark:text-gray-400">
                {searching ? "Searching…" : "No matching records found"}
              </p>
            ) : (
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {results.map((result) => (
                  <button
                    key={`${result.entityType}-${result.id}`}
                    type="button"
                    onClick={() => openResult(result)}
                    className="w-full px-4 py-2.5 text-left hover:bg-gray-50 dark:hover:bg-gray-800/60"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <p className="truncate text-sm font-medium text-gray-900 dark:text-white">
                        {result.label}
                      </p>
                      <span className="shrink-0 text-[10px] uppercase tracking-wide text-gray-400">
                        {result.entityType}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
                      {result.entityNumber}
                      {result.description ? ` · ${result.description}` : ""}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <ThemeToggle />

        <NotificationBell open={notifOpen} toggle={value=>{setNotifOpen(value);if(value)setProfileOpen(false)}} />

        <div className="relative">
          <button
            onClick={() => { setProfileOpen(!profileOpen); setNotifOpen(false); }}
            className="flex items-center gap-2 p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition"
          >
            <UserAvatar name={session?.user?.name} src={avatar} size="xs" />
            <span className="hidden sm:block text-sm font-medium text-gray-700 dark:text-gray-300 max-w-[120px] truncate">
              {session?.user?.name}
            </span>
            <ChevronDown className="w-3.5 h-3.5 text-gray-400" />
          </button>

          {profileOpen && (
            <div className="absolute right-0 top-full mt-2 w-56 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl shadow-lg z-50 py-1">
              <div className="flex items-center gap-2.5 px-3 py-2 border-b border-gray-100 dark:border-gray-800">
                <UserAvatar name={session?.user?.name} src={avatar} size="md" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-900 dark:text-white truncate">
                    {session?.user?.name}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                    {session?.user?.email}
                  </p>
                </div>
              </div>
              <Link onClick={()=>setProfileOpen(false)}
                href="/workspace/profile"
                className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
              >
                <User className="w-4 h-4" /> My settings
              </Link>
              <Link onClick={()=>setProfileOpen(false)} href="/workspace/staff" className="block px-3 py-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-800">Staff Portal</Link>
              <RecycleBin/>
              {session?.user?.roles?.some(r => ['ADMIN','SUPER_ADMIN'].includes(r)) && <Link onClick={()=>setProfileOpen(false)}
                href="/workspace/settings"
                className="flex items-center gap-2 px-3 py-2 text-sm text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800"
              >
                <Settings className="w-4 h-4" /> System settings
              </Link>}
              <div className="border-t border-gray-100 dark:border-gray-800 mt-1 pt-1">
                <button
                  onClick={async () => {
                    try {
                      const { clearOfflineData } = await import('@/lib/pwa/clear');
                      await clearOfflineData();
                    } catch {
                      // Sign out even if local cleanup fails.
                    }
                    try {
                      const registration = await navigator.serviceWorker?.getRegistration();
                      const sub = await registration?.pushManager?.getSubscription();
                      if (sub) await sub.unsubscribe();
                    } catch {
                      // The worker checks the authenticated session before displaying any alert.
                    }
                    window.location.href = '/api/signout';
                  }}
                  className="flex items-center gap-2 w-full px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950"
                >
                  <LogOut className="w-4 h-4" /> Sign out
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
