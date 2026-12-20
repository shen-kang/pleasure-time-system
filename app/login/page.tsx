"use client";

import { ArrowLeft, Gamepad2, Lock, LogIn, LogOut, ShieldCheck, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

const ALLOW_PUBLIC_SIGNUP = process.env.NEXT_PUBLIC_ALLOW_SIGNUP === "true";

function authErrorMessage(message: string, mode: "login" | "signup" | "mfa") {
  const normalized = message.toLowerCase();
  if (mode === "mfa") {
    if (normalized.includes("invalid totp") || normalized.includes("invalid code") || normalized.includes("verification failed")) {
      return "6 位验证码不正确或已过期，请查看手机验证器的最新数字。";
    }
    if (normalized.includes("rate limit")) return "尝试次数过多，请稍后再试。";
    return `两步验证失败：${message}`;
  }
  if (normalized.includes("invalid login credentials")) return "邮箱或密码不正确。";
  if (normalized.includes("email not confirmed")) return "邮箱还没有验证，请先打开验证邮件完成确认。";
  if (normalized.includes("user already registered")) return "这个邮箱已经注册，请返回登录。";
  if (normalized.includes("signups not allowed")) return "当前系统仅限授权账号登录，已关闭新用户注册。";
  if (normalized.includes("password should be")) return "密码至少需要 6 位。";
  if (normalized.includes("rate limit")) return "尝试次数过多，请稍后再试。";
  return `${mode === "signup" ? "注册" : "登录"}失败：${message}`;
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [mfaStep, setMfaStep] = useState(false);
  const [mfaEmail, setMfaEmail] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let active = true;
    (async () => {
      const { data: { session } } = await client.auth.getSession();
      if (!active || !session) return;
      const { data: aalData } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!active) return;
      if (aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2") {
        setMfaEmail(session.user.email || "");
        setMfaStep(true);
        return;
      }
      router.replace("/");
    })();
    return () => { active = false; };
  }, [router]);

  async function handlePasswordSubmit() {
    setMessage("");
    setError("");
    if (!supabase) { setError("云端服务尚未配置，请检查环境变量。"); return; }
    setBusy(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      if (isSignUp && ALLOW_PUBLIC_SIGNUP) {
        const { data, error: signUpError } = await supabase.auth.signUp({ email: normalizedEmail, password });
        if (signUpError) throw signUpError;
        if (data.user?.identities?.length === 0) {
          setError("这个邮箱已经注册，请返回登录。");
        } else if (data.session) {
          router.replace("/");
        } else {
          setMessage("注册成功，请查收验证邮件后登录。");
        }
      } else {
        const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
        if (signInError) throw signInError;
        const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (aalData?.nextLevel === "aal2" && aalData.currentLevel !== "aal2") {
          setMfaEmail(data.user?.email || normalizedEmail);
          setMfaCode("");
          setMfaStep(true);
          return;
        }
        router.replace("/");
      }
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "操作失败，请重试";
      setError(authErrorMessage(detail, isSignUp && ALLOW_PUBLIC_SIGNUP ? "signup" : "login"));
    } finally {
      setBusy(false);
    }
  }

  async function handleMfaSubmit() {
    setMessage("");
    setError("");
    if (!supabase) { setError("云端服务尚未配置，请检查环境变量。"); return; }
    const cleanedCode = mfaCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError("请输入验证器中的 6 位数字验证码。");
      return;
    }
    setBusy(true);
    try {
      const { data: factorsData, error: factorsError } = await supabase.auth.mfa.listFactors();
      if (factorsError) throw factorsError;
      const totpFactor = (factorsData?.totp || []).find((item) => item.status === "verified") || factorsData?.totp?.[0];
      if (!totpFactor) {
        router.replace("/");
        return;
      }
      const { data: challengeData, error: challengeError } = await supabase.auth.mfa.challenge({
        factorId: totpFactor.id
      });
      if (challengeError) throw challengeError;

      const { error: verifyError } = await supabase.auth.mfa.verify({
        factorId: totpFactor.id,
        challengeId: challengeData.id,
        code: cleanedCode
      });
      if (verifyError) throw verifyError;

      router.replace("/");
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "验证失败，请重试";
      setError(authErrorMessage(detail, "mfa"));
    } finally {
      setBusy(false);
    }
  }

  async function handleMfaSignOut() {
    setError("");
    setMessage("");
    setMfaCode("");
    setMfaStep(false);
    await supabase?.auth.signOut();
  }

  return (
    <main className="safe-bottom mx-auto flex min-h-screen w-full max-w-sm flex-col items-center justify-center gap-8 px-4 py-10">
      <div className="text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-lg border border-aqua/25 bg-aqua/10 text-aqua shadow-soft">
          {mfaStep ? <ShieldCheck size={26} /> : <Gamepad2 size={26} />}
        </div>
        <h1 className="mt-5 text-3xl font-semibold text-slate-50">人生游戏系统</h1>
        <p className="mt-2 text-sm text-slate-500">专注有回报，快乐有余额</p>
      </div>

      {mfaStep ? (
        <form
          onSubmit={(e) => { e.preventDefault(); void handleMfaSubmit(); }}
          className="relative flex w-full flex-col gap-5 overflow-hidden rounded-lg border border-line bg-panel p-6 shadow-deep"
        >
          <div className="absolute inset-x-0 top-0 h-px bg-emerald-400/80" />
          <div>
            <h2 className="text-lg font-semibold text-slate-100">两步安全验证</h2>
            <p className="mt-1 text-sm text-slate-500">
              {mfaEmail ? `已验证 ${mfaEmail} 密码，请输入手机验证器的 6 位动态码` : "请输入手机验证器的 6 位动态码"}
            </p>
          </div>

          <label className="flex flex-col gap-2 text-sm font-semibold text-slate-300">
            6 位动态验证码
            <input
              className="h-12 rounded-lg border border-line bg-canvas px-4 text-center font-mono text-xl tracking-[0.4em] text-slate-100 outline-none placeholder:text-slate-700 focus:border-aqua"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              placeholder="000000"
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
              required
            />
          </label>

          {error && <p className="rounded-lg border border-coral/30 bg-coral/10 p-3 text-sm text-coral">{error}</p>}

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={busy || mfaCode.length !== 6}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-aqua font-semibold text-ink shadow-soft hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ShieldCheck size={18} /> {busy ? "验证中..." : "验证并登录"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleMfaSignOut()}
              aria-label="切换账号"
              title="切换账号"
              className="flex h-12 w-12 items-center justify-center rounded-lg bg-elevated text-slate-200 hover:bg-line"
            >
              <LogOut size={18} />
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={(e) => { e.preventDefault(); void handlePasswordSubmit(); }}
          className="relative flex w-full flex-col gap-5 overflow-hidden rounded-lg border border-line bg-panel p-6 shadow-deep"
        >
          <div className="absolute inset-x-0 top-0 h-px bg-aqua/70" />
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{isSignUp && ALLOW_PUBLIC_SIGNUP ? "创建账户" : "欢迎回来"}</h2>
            <p className="mt-1 text-sm text-slate-500">{isSignUp && ALLOW_PUBLIC_SIGNUP ? "开始记录你的第一笔欢愉值" : "登录并继续今天的记录"}</p>
          </div>

          <label className="flex flex-col gap-2 text-sm font-semibold text-slate-300">
            邮箱
            <input
              className="h-12 rounded-lg border border-line bg-canvas px-4 text-slate-100 outline-none placeholder:text-slate-700 focus:border-aqua"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </label>

          <label className="flex flex-col gap-2 text-sm font-semibold text-slate-300">
            密码
            <input
              className="h-12 rounded-lg border border-line bg-canvas px-4 text-slate-100 outline-none placeholder:text-slate-700 focus:border-aqua"
              type="password"
              autoComplete={isSignUp ? "new-password" : "current-password"}
              placeholder="输入登录密码"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
            />
          </label>

          {error && <p className="rounded-lg border border-coral/30 bg-coral/10 p-3 text-sm text-coral">{error}</p>}
          {message && <p className="rounded-lg border border-green-500/30 bg-green-500/10 p-3 text-sm text-leaf">{message}</p>}

          <div className="flex gap-3">
            {isSignUp && ALLOW_PUBLIC_SIGNUP ? (
              <>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-aqua font-semibold text-ink shadow-soft hover:brightness-110 disabled:cursor-wait disabled:opacity-50"
                >
                  <UserPlus size={18} /> {busy ? "注册中..." : "注册"}
                </button>
                <button
                  type="button"
                  onClick={() => setIsSignUp(false)}
                  aria-label="返回登录"
                  title="返回登录"
                  className="flex h-12 w-12 items-center justify-center rounded-lg bg-elevated text-slate-200 hover:bg-line"
                >
                  <ArrowLeft size={18} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-aqua font-semibold text-ink shadow-soft hover:brightness-110 disabled:cursor-wait disabled:opacity-50"
                >
                  <LogIn size={18} /> {busy ? "登录中..." : "登录"}
                </button>
                {ALLOW_PUBLIC_SIGNUP && (
                  <button
                    type="button"
                    onClick={() => setIsSignUp(true)}
                    className="h-12 rounded-lg bg-elevated px-4 font-semibold text-slate-200 transition hover:bg-line"
                  >
                    注册
                  </button>
                )}
              </>
            )}
          </div>

          {!ALLOW_PUBLIC_SIGNUP && (
            <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-500">
              <Lock size={12} /> 私人系统 · 仅限授权账号登录
            </p>
          )}
        </form>
      )}
    </main>
  );
}
