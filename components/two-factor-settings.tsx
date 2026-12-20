"use client";

import { Check, Copy, KeyRound, ShieldAlert, ShieldCheck, Smartphone, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type TotpFactor = {
  id: string;
  friendly_name?: string;
  status: string;
  created_at?: string;
};

type EnrollState = {
  factorId: string;
  qrCode: string;
  secret: string;
};

function formatMfaError(message: string) {
  const lower = message.toLowerCase();
  if (lower.includes("invalid totp") || lower.includes("invalid code") || lower.includes("verification failed")) {
    return "6 位验证码不正确或已过期，请对照验证器中的最新数字重试。";
  }
  if (lower.includes("aal2") || lower.includes("assurance level")) {
    return "出于安全要求，请先退出并用两步验证重新登录后，再执行关闭操作。";
  }
  if (lower.includes("rate limit")) {
    return "尝试过于频繁，请稍等一分钟后再试。";
  }
  return `操作失败：${message}`;
}

export function TwoFactorSettings({ onToast }: { onToast?: (text: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"enroll" | "verify" | "disable" | null>(null);
  const [verifiedFactors, setVerifiedFactors] = useState<TotpFactor[]>([]);
  const [currentAal, setCurrentAal] = useState<string | null>(null);
  const [enrollState, setEnrollState] = useState<EnrollState | null>(null);
  const [code, setCode] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [confirmDisableId, setConfirmDisableId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const loadMfaState = useCallback(async () => {
    const client = supabase;
    if (!client) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [{ data: factorsData, error: factorsError }, { data: aalData }] = await Promise.all([
        client.auth.mfa.listFactors(),
        client.auth.mfa.getAuthenticatorAssuranceLevel()
      ]);
      if (factorsError) throw factorsError;
      const verified = (factorsData?.totp || []).filter((item) => item.status === "verified");
      setVerifiedFactors(verified);
      setCurrentAal(aalData?.currentLevel || null);
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "加载两步验证状态失败";
      setError(formatMfaError(detail));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMfaState();
  }, [loadMfaState]);

  async function startEnroll() {
    const client = supabase;
    if (!client || busy) return;
    setBusy("enroll");
    setError("");
    setCode("");
    try {
      // Clean up any leftover unverified TOTP factors so enroll never collides on friendlyName
      const { data: existing } = await client.auth.mfa.listFactors();
      const unverified = (existing?.all || []).filter(
        (item) => item.factor_type === "totp" && item.status === "unverified"
      );
      for (const factor of unverified) {
        await client.auth.mfa.unenroll({ factorId: factor.id });
      }

      const { data, error: enrollError } = await client.auth.mfa.enroll({
        factorType: "totp",
        issuer: "LifeDPS",
        friendlyName: "手机验证器"
      });
      if (enrollError) throw enrollError;

      setEnrollState({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret
      });
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "发起绑定失败";
      setError(formatMfaError(detail));
    } finally {
      setBusy(null);
    }
  }

  async function cancelEnroll() {
    const client = supabase;
    const pendingId = enrollState?.factorId;
    setEnrollState(null);
    setCode("");
    setError("");
    if (client && pendingId) {
      await client.auth.mfa.unenroll({ factorId: pendingId }).catch(() => undefined);
    }
  }

  async function confirmEnroll() {
    const client = supabase;
    if (!client || !enrollState || busy) return;
    const cleanedCode = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanedCode)) {
      setError("请输入验证器中显示的 6 位数字验证码。");
      return;
    }
    setBusy("verify");
    setError("");
    try {
      const { data: challengeData, error: challengeError } = await client.auth.mfa.challenge({
        factorId: enrollState.factorId
      });
      if (challengeError) throw challengeError;

      const { error: verifyError } = await client.auth.mfa.verify({
        factorId: enrollState.factorId,
        challengeId: challengeData.id,
        code: cleanedCode
      });
      if (verifyError) throw verifyError;

      setEnrollState(null);
      setCode("");
      await loadMfaState();
      onToast?.("两步验证（2FA）已开启");
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "验证失败";
      setError(formatMfaError(detail));
    } finally {
      setBusy(null);
    }
  }

  async function disableFactor(factorId: string) {
    const client = supabase;
    if (!client || busy) return;
    setBusy("disable");
    setError("");
    try {
      const { error: unenrollError } = await client.auth.mfa.unenroll({ factorId });
      if (unenrollError) throw unenrollError;
      setConfirmDisableId(null);
      await loadMfaState();
      onToast?.("两步验证已关闭");
    } catch (caught: unknown) {
      const detail = caught instanceof Error ? caught.message : "关闭失败";
      setError(formatMfaError(detail));
    } finally {
      setBusy(null);
    }
  }

  async function copySecret() {
    if (!enrollState?.secret) return;
    try {
      await navigator.clipboard.writeText(enrollState.secret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 1800);
    } catch {
      setError("无法自动复制，请长按手动复制上方密钥。");
    }
  }

  if (!supabase) return null;

  const isEnabled = verifiedFactors.length > 0;

  return (
    <section className="mb-5 border-b border-line pb-5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isEnabled ? (
            <ShieldCheck size={17} className="text-emerald-400" />
          ) : (
            <ShieldAlert size={17} className="text-amber-400" />
          )}
          <p className="text-sm font-semibold text-slate-300">两步验证（2FA）</p>
        </div>
        {!loading && (
          <span
            className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
              isEnabled
                ? "border-emerald-400/35 bg-emerald-400/10 text-emerald-300"
                : "border-amber-400/35 bg-amber-400/10 text-amber-300"
            }`}
          >
            {isEnabled ? "已保护" : "未开启"}
          </span>
        )}
      </div>

      {loading ? (
        <p className="mt-2.5 text-xs text-slate-500">正在检查账号安全状态...</p>
      ) : enrollState ? (
        <div className="mt-3 space-y-3 rounded-lg border border-aqua/30 bg-canvas/55 p-3">
          <p className="text-xs leading-5 text-slate-300">
            1. 打开手机上的 <strong className="text-slate-100">苹果「密码」App</strong>、Google Authenticator 或 1Password 扫描二维码：
          </p>
          <div className="flex justify-center">
            <div className="rounded-xl bg-white p-2.5 shadow-sm">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={enrollState.qrCode} alt="两步验证二维码" className="h-40 w-40" />
            </div>
          </div>
          <div className="rounded-lg border border-line bg-elevated px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] text-slate-400">
                <KeyRound size={12} /> 手动密钥（建议抄存备份）
              </span>
              <button
                type="button"
                onClick={() => void copySecret()}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-aqua hover:underline"
              >
                {copiedSecret ? <><Check size={12} />已复制</> : <><Copy size={12} />复制</>}
              </button>
            </div>
            <p className="mt-1 select-all break-all font-mono text-xs text-slate-200">{enrollState.secret}</p>
          </div>
          <div>
            <label className="block text-xs text-slate-300">
              2. 输入验证器中显示的 6 位数字：
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="例如 123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void confirmEnroll();
                  }
                }}
                className="mt-1.5 h-11 w-full rounded-lg border border-line bg-canvas px-3 text-center font-mono text-lg tracking-[0.35em] text-slate-100 outline-none focus:border-aqua"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy !== null || code.length !== 6}
              onClick={() => void confirmEnroll()}
              className="h-10 flex-1 rounded-lg bg-aqua text-xs font-bold text-ink transition hover:brightness-105 disabled:opacity-45"
            >
              {busy === "verify" ? "验证中..." : "验证并开启"}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void cancelEnroll()}
              className="h-10 rounded-lg border border-line bg-elevated px-3 text-xs font-semibold text-slate-300 hover:border-slate-500"
            >
              取消
            </button>
          </div>
        </div>
      ) : isEnabled ? (
        <div className="mt-3 space-y-2.5">
          <p className="text-xs leading-5 text-slate-500">
            登录时除了密码，还需要输入手机验证器生成的 6 位动态码，大幅降低盗号风险。
          </p>
          {verifiedFactors.map((factor) => (
            <div key={factor.id} className="rounded-lg border border-emerald-400/25 bg-emerald-400/5 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
                    <Smartphone size={14} className="text-emerald-400" />
                    {factor.friendly_name || "手机验证器（TOTP）"}
                  </p>
                  {factor.created_at && (
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      绑定于 {factor.created_at.slice(0, 10)}
                    </p>
                  )}
                </div>
                {confirmDisableId === factor.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void disableFactor(factor.id)}
                      className="rounded-md bg-coral px-2.5 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                    >
                      {busy === "disable" ? "关闭中..." : "确认关闭"}
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => setConfirmDisableId(null)}
                      className="rounded-md border border-line bg-elevated px-2 py-1 text-[11px] text-slate-300"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDisableId(factor.id)}
                    className="inline-flex items-center gap-1 rounded-md border border-line bg-elevated px-2.5 py-1 text-[11px] font-semibold text-slate-400 transition hover:border-coral/40 hover:text-coral"
                  >
                    <Trash2 size={12} />关闭
                  </button>
                )}
              </div>
              {currentAal !== "aal2" && confirmDisableId === factor.id && (
                <p className="mt-2 text-[11px] leading-4 text-amber-300">
                  提示：如果关闭失败，请先退出并通过两步验证重新登录后再解绑。
                </p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-2.5">
          <p className="text-xs leading-5 text-slate-500">
            绑定手机验证器（支持 iPhone「密码」、Google Authenticator、1Password）。开启后，新设备登录必须额外输入 6 位动态验证码。
          </p>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void startEnroll()}
            className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-aqua/35 bg-aqua/10 text-sm font-semibold text-aqua transition hover:bg-aqua hover:text-ink disabled:opacity-50"
          >
            <ShieldCheck size={16} />
            {busy === "enroll" ? "正在生成二维码..." : "开启两步验证（2FA）"}
          </button>
        </div>
      )}

      {error && (
        <p className="mt-3 rounded-lg border border-coral/30 bg-coral/10 px-3 py-2 text-xs leading-5 text-coral">
          {error}
        </p>
      )}
    </section>
  );
}
