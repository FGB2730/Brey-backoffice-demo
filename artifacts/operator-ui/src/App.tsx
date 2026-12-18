import { type FormEvent, type ReactNode, useState } from "react";
import { Switch, Route, Router as WouterRouter, Redirect, useLocation } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "@/lib/queryClient";
import { api, ApiError } from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { Shell } from "@/components/Shell";
import Dashboard from "@/pages/Dashboard";
import Closings from "@/pages/Closings";
import ClosingDetail from "@/pages/ClosingDetail";
import ClosingWizard from "@/pages/ClosingWizard";
import NavView from "@/pages/NavView";
import Positions from "@/pages/Positions";
import UserLedger from "@/pages/UserLedger";
import CotaHistory from "@/pages/CotaHistory";
import AuditLogs from "@/pages/AuditLogs";
import Events from "@/pages/Events";
import Investments from "@/pages/Investments";
import Redemptions from "@/pages/Redemptions";
import Portfolio from "@/pages/Portfolio";
import Prices from "@/pages/Prices";
import Calendar from "@/pages/Calendar";
import ProductSettings from "@/pages/ProductSettings";
import ReceitaBrey from "@/pages/ReceitaBrey";
import LiquidityPlanning from "@/pages/LiquidityPlanning";
import RedemptionPayables from "@/pages/RedemptionPayables";
import FxPartnerPayoutsQueue from "@/pages/FxPartnerPayoutsQueue";
import OperationalExceptions from "@/pages/OperationalExceptions";

const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

const DEMO_USER = "demo-operador";
const DEMO_PASS = "demo-brey-2026";

const authLayoutStyle: React.CSSProperties = {
  minHeight: "100dvh",
  display: "flex",
  flexDirection: "row",
};

const authLeftPanelStyle: React.CSSProperties = {
  flex: "0 0 420px",
  background: "#181650",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  justifyContent: "space-between",
  padding: "48px 44px",
  position: "relative",
  overflow: "hidden",
};

const authRightPanelStyle: React.CSSProperties = {
  flex: 1,
  background: "#f9f9f8",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  padding: "48px 40px",
  minWidth: 0,
};

const authCardStyle: React.CSSProperties = {
  width: "100%",
  maxWidth: 420,
  background: "#ffffff",
  borderRadius: 16,
  border: "1px solid #f0f0ef",
  boxShadow: "0 8px 30px rgba(0,0,0,0.04)",
  padding: "40px",
};

function AuthLeft() {
  return (
    <div style={authLeftPanelStyle}>
      <div style={{
        position: "absolute", bottom: -80, right: -80,
        width: 320, height: 320, borderRadius: "50%",
        background: "rgba(255,255,255,0.04)",
        pointerEvents: "none",
      }} />
      <div style={{
        position: "absolute", bottom: 60, right: -40,
        width: 180, height: 180, borderRadius: "50%",
        background: "rgba(255,255,255,0.06)",
        pointerEvents: "none",
      }} />

      <div>
        <img
          src={`${basePath}/logo-clean.png`}
          alt="BREY"
          style={{ height: 56, width: "auto" }}
        />
      </div>

      <div>
        <p style={{
          fontFamily: "'Montserrat', sans-serif",
          fontWeight: 700,
          fontSize: 26,
          color: "#ffffff",
          lineHeight: 1.3,
          margin: "0 0 14px",
          letterSpacing: "-0.3px",
        }}>
          Backoffice<br />Operacional
        </p>
        <p style={{
          fontFamily: "'Open Sans', sans-serif",
          fontSize: 14,
          color: "rgba(255,255,255,0.55)",
          lineHeight: 1.6,
          margin: 0,
        }}>
          Gestão de cotas, NAV, liquidez<br />
          e posições do fundo BREY Demo.
        </p>
      </div>

      <div style={{
        display: "flex", alignItems: "center", gap: 8,
        background: "rgba(255,255,255,0.08)",
        borderRadius: 8, padding: "8px 14px",
      }}>
        <div style={{
          width: 8, height: 8, borderRadius: "50%",
          background: "#4ade80",
          boxShadow: "0 0 0 2px rgba(74,222,128,0.3)",
        }} />
        <span style={{
          fontFamily: "'Open Sans', sans-serif",
          fontSize: 12,
          color: "rgba(255,255,255,0.85)",
          letterSpacing: "0.02em",
        }}>Demo com dados fictícios</span>
      </div>
    </div>
  );
}

function SignInPage() {
  const [, setLocation] = useLocation();
  const [username, setUsername] = useState(DEMO_USER);
  const [password, setPassword] = useState(DEMO_PASS);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.post<{ token: string; username: string; role: string }>(
        "/demo/login",
        { username: username.trim(), password },
      );
      window.localStorage.setItem("brey-demo-session", res.token);
      queryClient.clear();
      setLocation("/", { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError("Usuário ou senha da demo inválidos.");
      } else {
        setError("Não foi possível iniciar a sessão de demonstração.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={authLayoutStyle}>
      <AuthLeft />
      <div style={authRightPanelStyle}>
        <div style={authCardStyle}>
          <div style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            background: "#eef2ff",
            color: "#181650",
            border: "1px solid #c7d2fe",
            borderRadius: 999,
            padding: "4px 12px",
            fontSize: 12,
            fontWeight: 600,
            marginBottom: 16,
            fontFamily: "'Open Sans', sans-serif",
          }}>
            Demo com dados fictícios
          </div>

          <h1 style={{
            fontFamily: "'Montserrat', sans-serif",
            fontWeight: 700,
            fontSize: 22,
            color: "#0c0a09",
            margin: "0 0 6px",
          }}>
            Entrar no BREY Demo
          </h1>
          <p style={{
            fontFamily: "'Open Sans', sans-serif",
            fontSize: 13,
            color: "#586174",
            margin: "0 0 20px",
            lineHeight: 1.5,
          }}>
            Ambiente público de demonstração. Nenhum dado ou pagamento é real.
          </p>

          <div style={{
            background: "#f6f7fb",
            border: "1px solid #e3e5ed",
            borderRadius: 10,
            padding: "12px 14px",
            marginBottom: 20,
            fontFamily: "'Open Sans', sans-serif",
            fontSize: 13,
            color: "#181650",
          }}>
            <div style={{ fontWeight: 600, marginBottom: 4 }}>Credenciais da demo</div>
            <div>Usuário: <strong style={{ fontFamily: "monospace" }}>{DEMO_USER}</strong></div>
            <div>Senha: <strong style={{ fontFamily: "monospace" }}>{DEMO_PASS}</strong></div>
          </div>

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#0c0a09" }}>Usuário</span>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                required
                style={{
                  border: "1px solid #e3e5ed",
                  borderRadius: 8,
                  padding: "10px 12px",
                  fontSize: 14,
                  color: "#0c0a09",
                  background: "#fff",
                }}
              />
            </label>

            <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "#0c0a09" }}>Senha</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
                style={{
                  border: "1px solid #e3e5ed",
                  borderRadius: 8,
                  padding: "10px 12px",
                  fontSize: 14,
                  color: "#0c0a09",
                  background: "#fff",
                }}
              />
            </label>

            {error && (
              <div style={{
                background: "#fef2f2",
                border: "1px solid #fecaca",
                color: "#9b1c1c",
                borderRadius: 8,
                padding: "10px 12px",
                fontSize: 13,
              }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              style={{
                marginTop: 4,
                background: "#181650",
                color: "#ffffff",
                border: "none",
                borderRadius: 8,
                padding: "11px 16px",
                fontWeight: 600,
                fontSize: 14,
                cursor: loading ? "wait" : "pointer",
                opacity: loading ? 0.75 : 1,
                fontFamily: "'Open Sans', sans-serif",
              }}
            >
              {loading ? "Entrando..." : "Entrar na demo"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function OperatorGate({ children }: { children: ReactNode }) {
  const token = typeof window !== "undefined" ? window.localStorage.getItem("brey-demo-session") : null;
  const { data, isLoading, error, refetch } = useMe();

  if (!token) {
    return <Redirect to="/sign-in" />;
  }

  if (isLoading) {
    return (
      <div style={{
        minHeight: "100dvh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}>
        <span style={{
          fontFamily: "'Open Sans', sans-serif",
          fontSize: 14,
          color: "#586174",
        }}>Carregando…</span>
      </div>
    );
  }

  if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
    window.localStorage.removeItem("brey-demo-session");
    return <Redirect to="/sign-in" />;
  }

  if (error) {
    return (
      <div style={{
        minHeight: "100dvh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 16,
      }}>
        <p style={{
          fontFamily: "'Open Sans', sans-serif",
          fontSize: 14,
          color: "#586174",
          textAlign: "center",
          maxWidth: 360,
        }}>
          Não foi possível verificar sua sessão. Verifique a conexão e tente novamente.
        </p>
        <button
          onClick={() => void refetch()}
          style={{
            background: "#181650",
            color: "#fff",
            border: "none",
            borderRadius: 8,
            padding: "10px 28px",
            fontWeight: 600,
            fontSize: 14,
            fontFamily: "'Open Sans', sans-serif",
            cursor: "pointer",
          }}
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  if (data) return <>{children}</>;
  return null;
}

function Protected({ children }: { children: ReactNode }) {
  return (
    <OperatorGate>
      <Shell>{children}</Shell>
    </OperatorGate>
  );
}

function NotFound() {
  return (
    <div className="panel panel-pad">
      <h1 className="h1">Página não encontrada</h1>
      <p className="muted">Escolha uma seção na barra lateral.</p>
    </div>
  );
}

function AppRoutes() {
  return (
    <QueryClientProvider client={queryClient}>
      <Switch>
        <Route path="/sign-in/*?" component={SignInPage} />
        <Route path="/sign-up/*?">
          <Redirect to="/sign-in" />
        </Route>
        <Route path="/">
          <Protected><Dashboard /></Protected>
        </Route>
        <Route path="/closings/new">
          <Protected><ClosingWizard /></Protected>
        </Route>
        <Route path="/closings/:date">
          <Protected><ClosingDetail /></Protected>
        </Route>
        <Route path="/closings">
          <Protected><Closings /></Protected>
        </Route>
        <Route path="/nav">
          <Protected><NavView /></Protected>
        </Route>
        <Route path="/positions/:userId">
          <Protected><UserLedger /></Protected>
        </Route>
        <Route path="/positions">
          <Protected><Positions /></Protected>
        </Route>
        <Route path="/cota-history">
          <Protected><CotaHistory /></Protected>
        </Route>
        <Route path="/events">
          <Protected><Events /></Protected>
        </Route>
        <Route path="/investments">
          <Protected><Investments /></Protected>
        </Route>
        <Route path="/redemptions">
          <Protected><Redemptions /></Protected>
        </Route>
        <Route path="/portfolio">
          <Protected><Portfolio /></Protected>
        </Route>
        <Route path="/prices">
          <Protected><Prices /></Protected>
        </Route>
        <Route path="/calendar">
          <Protected><Calendar /></Protected>
        </Route>
        <Route path="/product">
          <Protected><ProductSettings /></Protected>
        </Route>
        <Route path="/receita-brey">
          <Protected><ReceitaBrey /></Protected>
        </Route>
        <Route path="/planejamento-liquidez">
          <Protected><LiquidityPlanning /></Protected>
        </Route>
        <Route path="/resgates-a-pagar">
          <Protected><RedemptionPayables /></Protected>
        </Route>
        <Route path="/pagamentos-manuais">
          <Protected><FxPartnerPayoutsQueue /></Protected>
        </Route>
        <Route path="/excecoes-operacionais">
          <Protected><OperationalExceptions /></Protected>
        </Route>
        <Route path="/audit">
          <Protected><AuditLogs /></Protected>
        </Route>
        <Route>
          <Protected><NotFound /></Protected>
        </Route>
      </Switch>
    </QueryClientProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <AppRoutes />
    </WouterRouter>
  );
}

export default App;
