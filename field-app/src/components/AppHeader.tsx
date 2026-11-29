/**
 * Encabezado común de Admin y Técnico: marca, estado de red, avatar y menú de cuenta con cambio de rol
 * y cierre de sesión. Variante `standard` (inicio y admin) o `minimal` (pantallas secundarias del técnico).
 * Solo presenta; no contiene reglas de autorización (ver `docs/ARCHITECTURE.md`).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BrandLockup } from "./common/BrandLockup";

export interface AppHeaderUser {
  displayName: string;
  roleLabel: string;
  /** Dato de soporte bajo el rol (p. ej. el dispositivo del técnico). */
  detail?: string;
}

export type AppHeaderStatusTone = "positive" | "warning" | "negative";

export type AppHeaderVariant = "standard" | "minimal";

export interface AppHeaderMenuAction {
  id: "sync-and-refresh" | "retry";
  label: string;
  busyLabel: string;
  icon: ReactNode;
  disabled?: boolean;
  busy?: boolean;
  onSelect: () => void;
}

export interface AppHeaderStatus {
  label: string;
  tone: AppHeaderStatusTone;
}

/** Acción del menú de cuenta que abre un diálogo (por ejemplo, el seguimiento del administrador). */
export interface AppHeaderAccountAction {
  label: string;
  detail: string;
  icon: ReactNode;
  onSelect: () => void;
}

export interface AppHeaderProps {
  role: "admin" | "field";
  title: string;
  description: string;
  user: AppHeaderUser;
  variant?: AppHeaderVariant;
  menuActions?: readonly AppHeaderMenuAction[];
  accountAction?: AppHeaderAccountAction;
  viewKey?: string;
  context?: ReactNode;
  status?: AppHeaderStatus;
  actions?: ReactNode;
  onLogout?: () => void;
  roleSwitch?: AppHeaderRoleSwitch;
}

export interface AppHeaderRoleSwitch {
  label: string;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onSelect: () => void;
}

export function AppHeader(props: AppHeaderProps) {
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuId = `app-header-account-menu-${useId().replace(/:/g, "")}`;

  useEffect(() => {
    if (!isAccountMenuOpen) return;

    const closeFromOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (accountMenuRef.current?.contains(target) || accountButtonRef.current?.contains(target)) return;
      closeAccountMenu();
    };
    const closeFromKeyboard = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      closeAccountMenu();
    };

    document.addEventListener("pointerdown", closeFromOutside);
    document.addEventListener("keydown", closeFromKeyboard);
    return () => {
      document.removeEventListener("pointerdown", closeFromOutside);
      document.removeEventListener("keydown", closeFromKeyboard);
    };
  }, [isAccountMenuOpen]);

  useEffect(() => {
    setIsAccountMenuOpen(false);
  }, [props.viewKey]);

  function closeAccountMenu(): void {
    setIsAccountMenuOpen(false);
    window.requestAnimationFrame(() => accountButtonRef.current?.focus());
  }

  function toggleAccountMenu(): void {
    setIsAccountMenuOpen((current) => !current);
  }

  function logout(): void {
    setIsAccountMenuOpen(false);
    props.onLogout?.();
  }

  /** El foco vuelve al avatar antes de abrir el diálogo, para que el diálogo lo devuelva al cerrarse (no al menú oculto). */
  function openAccountAction(): void {
    setIsAccountMenuOpen(false);
    accountButtonRef.current?.focus();
    props.accountAction?.onSelect();
  }

  return (
    <header className={`app-header app-shell app-header--${props.role}`} data-shell="shared" data-variant={props.variant ?? "standard"}>
      <div className="app-header__topbar-transition">
        <div className="app-header__topbar">
          <div className="identity-brand-row app-header__brand">
            <BrandLockup area={props.role === "admin" ? "OPERACIONES" : "CAMPO"} />
          </div>

          <div className="app-header__topbar-actions">
            {props.status ? <HeaderStatus status={props.status} /> : null}
            <div className="app-header__account">
              <button
                ref={accountButtonRef}
                className="app-header__account-trigger"
                type="button"
                aria-label={`Abrir menú de ${props.user.displayName}`}
                aria-haspopup="menu"
                aria-expanded={isAccountMenuOpen}
                aria-controls={accountMenuId}
                onClick={toggleAccountMenu}
              >
                <span className="app-header__avatar" aria-hidden="true">{initials(props.user.displayName)}</span>
                <span className="app-header__chevron" aria-hidden="true" />
              </button>

              <div
                ref={accountMenuRef}
                id={accountMenuId}
                className="app-header__account-menu"
                role="menu"
                aria-label="Menú de usuario"
                aria-hidden={!isAccountMenuOpen}
                data-open={isAccountMenuOpen}
              >
                <div className="app-header__account-info">
                  <strong>{props.user.displayName}</strong>
                  <span>{props.user.roleLabel}</span>
                  {props.user.detail ? <span className="app-header__account-detail">{props.user.detail}</span> : null}
                </div>
                {props.roleSwitch ? (
                  <div className="app-header__menu-actions" role="group" aria-label="Rol activo">
                    <span className="app-header__menu-section-title">Cambiar rol</span>
                    <button className="app-header__menu-action" type="button" role="menuitem"
                      disabled={props.roleSwitch.disabled || props.roleSwitch.busy}
                      aria-busy={props.roleSwitch.busy || undefined} onClick={props.roleSwitch.onSelect}>
                      {props.roleSwitch.busy ? "Cambiando rol…" : props.roleSwitch.label}
                    </button>
                    {props.roleSwitch.error ? <p className="app-header__role-error" role="alert">{props.roleSwitch.error}</p> : null}
                  </div>
                ) : null}
                {props.menuActions?.length ? (
                  <div className="app-header__menu-actions" role="group" aria-label="Sincronización">
                    <span className="app-header__menu-section-title">Sincronización</span>
                    {props.menuActions.map((action) => (
                      <button
                        key={action.id}
                        className="app-header__menu-action"
                        type="button"
                        role="menuitem"
                        disabled={action.disabled || action.busy}
                        aria-busy={action.busy || undefined}
                        onClick={action.onSelect}
                      >
                        <span className="app-header__menu-action-icon" aria-hidden="true">{action.icon}</span>
                        <span>{action.busy ? action.busyLabel : action.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
                {props.accountAction ? (
                  <div className="app-header__menu-actions" role="group" aria-label="Seguimiento">
                    <span className="app-header__menu-section-title">Seguimiento</span>
                    <button className="app-header__menu-action" type="button" role="menuitem" onClick={openAccountAction}>
                      <span className="app-header__menu-action-icon" aria-hidden="true">{props.accountAction.icon}</span>
                      <span>{props.accountAction.label}</span>
                      <span className="app-header__menu-action-detail">{props.accountAction.detail}</span>
                    </button>
                  </div>
                ) : null}
                {props.onLogout ? (
                  <button className="app-header__logout" type="button" role="menuitem" onClick={logout}>
                    Cerrar sesión
                  </button>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>

      {props.variant !== "minimal" ? (
        <div className="app-header__body">
          <div className="identity-block">
            <HeaderTitle title={props.title} description={props.description} />
            {props.context ? <div className="header-context">{props.context}</div> : null}
          </div>
          {props.actions ? <div className="app-header__actions">{props.actions}</div> : null}
        </div>
      ) : null}
    </header>
  );
}

function HeaderStatus({ status }: { status: AppHeaderStatus }) {
  return (
    <div className="app-header__status">
      <span className={`app-status-badge app-status-badge--${status.tone}`}>
        <span className={`app-status-badge__dot app-status-badge__dot--${status.tone}`} aria-hidden="true" />
        <span>{status.label}</span>
      </span>
    </div>
  );
}

function HeaderTitle({ title, description }: { title: string; description: string }) {
  return (
    <div className="app-header__heading">
      <h1>{title}</h1>
      {description ? <p className="app-header__description">{description}</p> : null}
    </div>
  );
}

function initials(value: string): string {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("") || "AD";
}
