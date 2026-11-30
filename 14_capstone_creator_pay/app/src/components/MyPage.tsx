import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { useCreatorPay } from "../App";
import { type CreatorView, creatorPda, fetchCreator, registerAccounts } from "../lib/creatorPay";
import { IS_LOCAL, humanError } from "../config";

const HANDLE_RE = /^[a-z0-9_-]{1,32}$/; // mirrors validate_handle() on-chain

export default function MyPage() {
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { program, refresh, version } = useCreatorPay();
  const [creator, setCreator] = useState<CreatorView | null | undefined>(undefined);
  const [handle, setHandle] = useState("");
  const [bio, setBio] = useState("");
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "ok" | "error"; text?: string }>({ kind: "idle" });

  useEffect(() => {
    if (!publicKey) return setCreator(undefined);
    fetchCreator(program, publicKey)
      .then((c) => {
        setCreator(c);
        if (c) setBio(c.bio);
      })
      .catch(() => setCreator(null));
  }, [program, publicKey, version]);

  if (!publicKey) {
    return (
      <section className="panel narrow">
        <h1>Моя страница</h1>
        <p className="muted">Подключите кошелёк, чтобы создать страницу автора и принимать чаевые.</p>
        {IS_LOCAL && <p className="muted small">На localnet доступен «Burner Wallet» — временный кошелёк прямо в браузере.</p>}
        <button className="primary" onClick={() => setVisible(true)}>
          Подключить кошелёк
        </button>
      </section>
    );
  }
  if (creator === undefined) return <p className="muted">Загрузка…</p>;

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setStatus({ kind: "busy" });
    try {
      await fn();
      setStatus({ kind: "ok", text: ok });
      refresh();
    } catch (e) {
      setStatus({ kind: "error", text: humanError(e) });
    }
  };

  if (creator) {
    return (
      <section className="panel narrow">
        <h1>@{creator.handle}</h1>
        <p>
          Ваша страница: <a href={`#/c/${creator.authority}`}>{`${window.location.origin}/#/c/${creator.authority}`}</a>
        </p>
        <label className="field">
          Описание <span className="muted small">({bio.length}/160)</span>
          <textarea rows={3} maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} />
        </label>
        <button
          className="primary"
          disabled={status.kind === "busy" || bio === creator.bio}
          onClick={() =>
            run(() => program.methods.updateProfile(bio).accountsStrict({ creator: creatorPda(publicKey), authority: publicKey }).rpc(), "Профиль обновлён")
          }
        >
          Сохранить
        </button>
        {status.text && <div className={status.kind === "error" ? "error" : "ok"}>{status.text}</div>}
      </section>
    );
  }

  const handleOk = HANDLE_RE.test(handle);
  return (
    <section className="panel narrow">
      <h1>Создать страницу автора</h1>
      <p className="muted">Один кошелёк — одна страница (PDA). Чаевые приходят напрямую на ваш адрес.</p>
      <label className="field">
        Ник
        <input value={handle} onChange={(e) => setHandle(e.target.value.trim())} placeholder="например, alice" maxLength={32} />
        {handle && !handleOk && <span className="warn small">Только a-z, 0-9, «-» и «_», до 32 символов</span>}
      </label>
      <label className="field">
        Описание <span className="muted small">({bio.length}/160)</span>
        <textarea rows={3} maxLength={160} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="О чём ваш контент?" />
      </label>
      <button
        className="primary"
        disabled={!handleOk || status.kind === "busy"}
        onClick={() => run(() => program.methods.registerCreator(handle, bio).accountsStrict(registerAccounts(publicKey)).rpc(), "Страница создана!")}
      >
        {status.kind === "busy" ? "Создание…" : "Создать страницу"}
      </button>
      {status.text && <div className={status.kind === "error" ? "error" : "ok"}>{status.text}</div>}
    </section>
  );
}
