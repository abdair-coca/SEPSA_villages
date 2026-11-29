/** Pantalla de inicio de sesión. Recuerda el último usuario, nunca la contraseña. */
import { useRef, useState, type FormEvent } from "react";
import type { DemoCredentials, Session } from "../domain/types";
import type { IdentityPort } from "../ports/identity";
import { persistRememberedUsername, readRememberedUsername } from "../adapters/browser/session-persistence";
import { BrandLockup } from "../components/common/BrandLockup";

export function LoginScreen({ authority, onAuthenticated }: { authority: IdentityPort; onAuthenticated: (session: Session) => void }) {
  const [username, setUsername] = useState(() => readRememberedUsername());
  const [password, setPassword] = useState("");
  const [rememberUsername, setRememberUsername] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const submitting = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    submitting.current = true;
    setError("");
    setBusy(true);
    try {
      const session = await authority.authenticate({ username, password } satisfies DemoCredentials);
      persistRememberedUsername(username, rememberUsername);
      onAuthenticated(session);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "No pudimos validar identidad."); } finally { submitting.current = false; setBusy(false); }
  }
  return (
    <main className="login-shell">
      <section className="login-card" aria-labelledby="login-title">
        <BrandLockup area="SISTEMA" />
        <h1 id="login-title">Iniciar sesión</h1>
        <form className="login-form" onSubmit={submit}>
          <label className="login-field">
            <span>Usuario</span>
            <input autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(event) => setUsername(event.target.value)} required aria-invalid={error ? true : undefined} />
          </label>
          <div className="login-field">
            <label htmlFor="login-password">Contraseña</label>
            <div className="login-field__control">
              <input id="login-password" type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required aria-invalid={error ? true : undefined} />
              <button type="button" className="login-field__toggle" aria-pressed={showPassword} aria-controls="login-password" onClick={() => setShowPassword((current) => !current)}>{showPassword ? "Ocultar" : "Mostrar"}</button>
            </div>
          </div>
          <label className="checkbox-field">
            <input type="checkbox" checked={rememberUsername} onChange={(event) => setRememberUsername(event.target.checked)} />
            <span>Recordar usuario en este dispositivo</span>
          </label>
          {error ? <p className="form-error login-form__error" role="alert">{error}</p> : null}
          <button className="primary-action login-form__submit" disabled={busy} aria-busy={busy || undefined}>{busy ? "Validando…" : "Ingresar"}</button>
        </form>
        <p className="login-card__note">La sesión dura 7 días. La contraseña no se guarda en la aplicación.</p>
      </section>
    </main>
  );
}
