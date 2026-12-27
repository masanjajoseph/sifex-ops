"use client";

import {useRouter} from 'next/navigation';
import Link from 'next/link';
import { useState, useCallback } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { getSession, signIn } from "next-auth/react";
import { clearOfflineData } from "@/lib/pwa/clear";
import { Eye, EyeOff, Loader2, AlertCircle } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const loginSchema = z.object({
  email: z.string().email("Valid email required"),
  password: z.string().min(1, "Password required"),
});

type LoginFormData = z.infer<typeof loginSchema>;

export function EnterpriseLoginForm() {
  const router=useRouter();
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [factor, setFactor] = useState<{ qr?: string; key?: string } | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormData>({ resolver: zodResolver(loginSchema) });

  const onSubmit = useCallback(async (data: LoginFormData) => {
    setServerError(null);

    try {
      if (!factor) {
        const response = await fetch('/api/auth/mfa', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        if (!response.ok) {
          setServerError(response.status === 401 ? 'Invalid email or password.' : 'Could not start verification. Please try again.');
          return;
        }
        setFactor(await response.json());
        return;
      }
      const result = await signIn("credentials", {
        email: data.email,
        password: data.password,
        code,
        redirect: false,
      });

      if (!result?.ok || result.error) {
        setCode('');
        setServerError('Verification failed. Use a fresh code. After five failed attempts wait five minutes.');
        return;
      }

      const user = (await getSession())?.user;
      if (!user?.id) throw new Error("Session unavailable");
      const owner = JSON.stringify([user.id, [...(user.roles ?? [])].sort(), [...(user.permissions ?? [])].sort()]);
      try {
        if (localStorage.getItem("sifex-offline-owner") !== owner) await clearOfflineData();
        localStorage.setItem("sifex-offline-owner", owner);
      } catch {
        await clearOfflineData();
      }
      if (recovery) { router.replace("/workspace/profile#account-security"); return; }
      const callback = new URLSearchParams(location.search).get("callbackUrl");
      if (callback && /^\/workspace\/(staff|hr|finance)\?request=[a-f0-9-]{36}$/i.test(callback)) {
        router.replace(callback);
        return;
      }
      router.replace(user.permissions?.includes("driver.view") &&
        (new URLSearchParams(location.search).get("callbackUrl") === "/driver" || user.roles?.includes("RIDER"))
        ? "/driver" : "/workspace");
    } catch (err) {
      console.error("[login] signIn failed", err);
      setServerError("Authentication failed. Please try again.");
    }
  }, [factor, code, recovery, router]);

  const checkCapsLock = useCallback((e: React.KeyboardEvent) => {
    setCapsLock(e.getModifierState("CapsLock"));
  }, []);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h2 className="text-2xl font-bold text-foreground tracking-tight">{factor ? 'Two-step verification' : 'Welcome back'}</h2>
        <p className="text-sm text-muted-foreground">
          {recovery ? 'Enter one unused recovery code. Other sessions will be signed out.' : factor ? 'Enter the six-digit code from your authenticator app.' : 'Sign in to your Sifex account'}
        </p>
      </div>

      <AnimatePresence>
        {serverError && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="flex items-start gap-3 p-4 rounded-lg bg-destructive/5 border border-destructive/20"
          >
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <p className="text-sm text-destructive">{serverError}</p>
          </motion.div>
        )}
      </AnimatePresence>

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div hidden={!!factor} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email">Email Address</Label>
          <Input
            {...register("email")}
            id="email"
            type="email"
            autoComplete="email"
            autoFocus
            placeholder="employee@company.com"
            disabled={isSubmitting}
            className={errors.email ? "border-destructive/50 focus-visible:ring-destructive/20" : ""}
          />
          {errors.email && (
            <p className="text-xs text-destructive/80">{errors.email.message}</p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-xs text-primary hover:text-primary/80 transition-colors"
            >
              Forgot?
            </Link>
          </div>
          <div className="relative">
            <Input
              {...register("password")}
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="••••••••"
              disabled={isSubmitting}
              onKeyDown={checkCapsLock}
              className={`pr-10 ${errors.password ? "border-destructive/50 focus-visible:ring-destructive/20" : ""}`}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              disabled={isSubmitting}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors disabled:cursor-not-allowed"
              aria-label={showPassword ? "Hide password" : "Show password"}
              tabIndex={-1}
            >
              {showPassword ? (
                <EyeOff className="w-4 h-4" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
            </button>
          </div>
          {capsLock && (
            <p className="text-xs text-amber-600 dark:text-amber-400">Caps Lock is on</p>
          )}
          {errors.password && (
            <p className="text-xs text-destructive/80">{errors.password.message}</p>
          )}
        </div>

        </div>
        {factor && (
          <div className="space-y-3">
            {factor.qr && <>
              <p className="text-sm">Scan this QR code in Google Authenticator or another TOTP app. Setup expires in 10 minutes.</p>
              <img className="mx-auto size-44" src={factor.qr} alt="Authenticator setup QR code" />
              <details className="text-sm"><summary className="cursor-pointer">Enter setup key manually</summary>
                <code className="break-all">{factor.key}</code>
              </details>
            </>}
            <Label htmlFor="code">{recovery ? 'Recovery code' : 'Authenticator code'}</Label>
            <Input id="code" autoFocus autoComplete="one-time-code" inputMode={recovery ? "text" : "numeric"} required
              className={recovery ? 'font-mono' : 'text-center text-lg tracking-[0.35em]'} maxLength={recovery ? 32 : 6} value={code}
              onChange={event => setCode(recovery ? event.target.value.replace(/[\s-]/g, '').slice(0,24) : event.target.value.replace(/\D/g, ''))} />
            {!factor.qr && <button type="button" className="block text-sm font-medium underline" disabled={isSubmitting}
              onClick={() => { setRecovery(!recovery); setCode(''); setServerError(null); }}>
              {recovery ? 'Use authenticator app' : 'Use a recovery code'}
            </button>}
            <button type="button" disabled={isSubmitting} className="text-sm underline"
              onClick={() => { setRecovery(false); setFactor(null); setCode(''); setServerError(null); }}>Back to password</button>
          </div>
        )}

        <Button
          type="submit"
          disabled={isSubmitting || (!!factor && code.length !== (recovery ? 24 : 6))}
          className="w-full h-10"
          size="lg"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Signing in...</span>
            </>
          ) : (
            <span>{factor ? 'Verify and sign in' : 'Sign In'}</span>
          )}
        </Button>
      </form>

      <div className="pt-2 border-t border-border/30 text-center">
        <p className="text-[11px] text-muted-foreground/60 font-mono">
          Enterprise Edition &bull; v1.0.0
        </p>
      </div>
    </div>
  );
}
