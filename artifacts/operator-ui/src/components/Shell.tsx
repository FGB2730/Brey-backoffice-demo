import { Link, useLocation } from "wouter";
import { type ReactNode, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, friendlyError, type Product } from "@/lib/api";
import { useMe } from "@/lib/useMe";
import { useSelectedProductId } from "@/lib/store";
import breyLogo from "@/assets/brey-logo.png";

type NavItem = { href: string; label: string };
type NavGroup = {
  label: string;
  items: NavItem[];
  defaultOpen?: boolean;
};

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Operação diária",
    defaultOpen: true,
    items: [
      { href: "/", label: "Visão geral" },
      { href: "/closings/new", label: "Fechamento de cota" },
      { href: "/closings", label: "Histórico de fechamentos" },
      { href: "/nav", label: "NAV do dia" },
    ],
  },
  {
    label: "Aportes & Resgates",
    defaultOpen: true,
    items: [
      { href: "/investments", label: "Aportes recebidos" },
      { href: "/redemptions", label: "Resgates recebidos" },
      { href: "/excecoes-operacionais", label: "Exceções Operacionais" },
      { href: "/planejamento-liquidez", label: "Planejamento de Liquidez" },
      { href: "/resgates-a-pagar", label: "Resgates a Pagar" },
      { href: "/pagamentos-manuais", label: "Pagamentos (FX Partner)" },
    ],
  },
  {
    label: "Patrimônio",
    defaultOpen: false,
    items: [
      { href: "/positions", label: "Posições dos cotistas" },
      { href: "/cota-history", label: "Histórico de cotas" },
      { href: "/portfolio", label: "Carteira" },
      { href: "/receita-brey", label: "Receita BREY" },
    ],
  },
  {
    label: "Configurações",
    defaultOpen: false,
    items: [
      { href: "/prices", label: "Preços de mercado" },
      { href: "/calendar", label: "Calendário de negociação" },
      { href: "/events", label: "Eventos FX Partner" },
      { href: "/product", label: "Produto" },
      { href: "/audit", label: "Log de auditoria" },
    ],
  },
];

function groupContainsRoute(group: NavGroup, loc: string): boolean {
  return group.items.some((item) =>
    item.href === "/" ? loc === "/" : loc === item.href || loc.startsWith(item.href + "/"),
  );
}

function CollapseGroup({
  group,
  loc,
}: {
  group: NavGroup;
  loc: string;
}) {
  const hasActive = groupContainsRoute(group, loc);
  const [open, setOpen] = useState(group.defaultOpen || hasActive);

  useEffect(() => {
    if (hasActive) setOpen(true);
  }, [hasActive]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      <button
        onClick={() => setOpen((v) => !v)}
        style={{
          all: "unset",
          cursor: "pointer",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 6px",
          borderRadius: 5,
          userSelect: "none",
        }}
        aria-expanded={open}
      >
        <span className="sb-label" style={{ margin: 0, letterSpacing: "0.07em" }}>
          {group.label}
        </span>
        <span
          style={{
            fontSize: 9,
            color: "#9697b8",
            transition: "transform 0.15s",
            transform: open ? "rotate(90deg)" : "rotate(0deg)",
            display: "inline-block",
          }}
        >
          ▶
        </span>
      </button>

      {open && (
        <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 2 }}>
          {group.items.map((item) => {
            const active =
              item.href === "/"
                ? loc === "/"
                : loc === item.href || loc.startsWith(item.href + "/");
            return (
              <Link key={item.href} href={item.href} className={active ? "active" : ""}>
                {item.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const [productId, setProductId] = useSelectedProductId();
  const [products, setProducts] = useState<Product[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api
      .get<{ items: Product[] }>("/products")
      .then((r) => {
        setProducts(r.items);
        const stillExists = productId && r.items.some((p) => p.id === productId);
        if (!stillExists && r.items.length > 0) {
          setProductId(r.items[0].id);
        } else if (r.items.length === 0 && productId) {
          setProductId(null);
        }
      })
      .catch((e: unknown) => setErr(friendlyError(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "240px 1fr", minHeight: "100vh" }}>
      <aside
        className="sidebar"
        style={{ padding: "18px 14px", display: "flex", flexDirection: "column" }}
      >
        <div style={{ padding: "4px 6px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
          <img
            src={breyLogo}
            alt="BREY Finance"
            style={{ width: "100%", maxWidth: 180, height: "auto", display: "block" }}
          />
          <span className="brand-tagline" style={{ paddingLeft: 2 }}>Backoffice · Demo</span>
        </div>
        <div className="sb-divider" />

        <div style={{ marginBottom: 16 }}>
          <label className="sb-label">Produto</label>
          <select
            className="select sb-select"
            style={{ width: "100%" }}
            value={productId ?? ""}
            onChange={(e) => setProductId(e.target.value || null)}
          >
            {products.length === 0 && <option value="">— nenhum produto —</option>}
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <nav style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {NAV_GROUPS.map((g) => (
            <CollapseGroup key={g.label} group={g} loc={loc} />
          ))}
        </nav>

        {err && (
          <div className="banner" style={{ marginTop: 16 }}>
            Erro de API: {err}
          </div>
        )}

        <div style={{ flex: 1 }} />
        <UserSection />
      </aside>

      <main style={{ padding: "24px 28px", maxWidth: 1400, width: "100%" }}>
        {products.length === 0 && !err ? (
          <NoProductsEmptyState onReload={() => setReload((n) => n + 1)} />
        ) : (
          children
        )}
      </main>
    </div>
  );
}

function UserSection() {
  const { data: me } = useMe();
  const qc = useQueryClient();
  const [, setLocation] = useLocation();

  const displayName = me?.email ? me.email.split("@")[0] : "demo-operador";
  const email = me?.email ?? "demo-operador@brey.test";

  const handleSignOut = () => {
    window.localStorage.removeItem("brey-demo-session");
    qc.clear();
    setLocation("/sign-in", { replace: true });
  };

  return (
    <>
      <div className="sb-divider" />
      <div style={{ padding: "4px 6px", display: "flex", alignItems: "center", gap: 8 }}>
        <div
          style={{
            width: 28,
            height: 28,
            borderRadius: "50%",
            background: "#2a2870",
            color: "#fff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 12,
            fontWeight: 700,
            flexShrink: 0,
          }}
        >
          {displayName[0]?.toUpperCase()}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: "#e8e8f4", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {displayName}
          </div>
          {email && (
            <div style={{ fontSize: 10, color: "#9697b8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {email}
            </div>
          )}
        </div>
        <button
          onClick={handleSignOut}
          title="Sair"
          style={{
            all: "unset",
            cursor: "pointer",
            color: "#9697b8",
            fontSize: 14,
            padding: "2px 4px",
            borderRadius: 4,
            flexShrink: 0,
          }}
          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "#ffffff"; }}
          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "#9697b8"; }}
        >
          ⎋
        </button>
      </div>
    </>
  );
}

function NoProductsEmptyState({ onReload: _onReload }: { onReload: () => void }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 }}>
      <h1 className="h1">Bem-vindo ao Backoffice BREY</h1>
      <div className="empty-state">
        <h2 className="h2" style={{ marginBottom: 8 }}>Nenhum produto encontrado</h2>
        <p style={{ marginTop: 0 }}>
          Nenhum produto BREY está configurado ainda. Configure o saldo de abertura
          para iniciar a operação.
        </p>
      </div>
    </div>
  );
}

export function RequireProduct({ children }: { children: (productId: string) => ReactNode }) {
  const [productId] = useSelectedProductId();
  if (!productId) {
    return (
      <div className="empty-state">
        <h2 className="h2" style={{ marginBottom: 6 }}>Selecione um produto</h2>
        <p className="muted" style={{ margin: 0 }}>
          Use o seletor de produto na barra lateral para escolher qual produto BREY visualizar.
        </p>
      </div>
    );
  }
  return <>{children(productId)}</>;
}
