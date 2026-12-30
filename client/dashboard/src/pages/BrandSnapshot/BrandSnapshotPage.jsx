import { useMemo, useRef, useState } from "react";
import { Button, Skeleton } from "@mui/material";
import { Download } from "lucide-react";
import { toast } from "react-toastify";
import { DataTable, MetricCell, MetricGrid, PageHeader, Panel, Tag } from "../../components/datum/index.js";
import { resolveBrandCurrency } from "../../lib/currency.js";
import useBrandSnapshot from "./useBrandSnapshot.js";
import SnapshotExportCard from "./SnapshotExportCard.jsx";
import { exportNodeToJpg } from "./exportJpg.js";
import { buildViewModel, canDownload, snapshotFilename } from "./brandSnapshotModel.js";

const truncate = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", display: "block", maxWidth: 360 };
const Trunc = ({ text }) => (
  <span title={text} style={truncate}>
    {text}
  </span>
);

const utmColumns = [
  { key: "rank", header: "#" },
  { key: "source", header: "Source", render: (r) => <Trunc text={r.source} /> },
  { key: "sessions", header: "Sessions", align: "right" },
  { key: "orders", header: "Orders", align: "right" },
  { key: "revenue", header: "Revenue", align: "right" },
  { key: "cvr", header: "CVR", align: "right" },
];
const productColumns = [
  { key: "rank", header: "#" },
  { key: "product", header: "Product", render: (r) => <Trunc text={r.product} /> },
  { key: "orders", header: "Orders", align: "right" },
  { key: "units", header: "Units", align: "right" },
  { key: "revenue", header: "Revenue", align: "right" },
  { key: "share", header: "Revenue Share", align: "right" },
];
const pageColumns = [
  { key: "rank", header: "#" },
  { key: "page", header: "Page", render: (r) => <Trunc text={r.page} /> },
  { key: "sessions", header: "Sessions", align: "right" },
  { key: "orders", header: "Orders", align: "right" },
  { key: "revenue", header: "Revenue", align: "right" },
  { key: "cvr", header: "CVR", align: "right" },
];
const psiColumns = [
  { key: "rank", header: "#" },
  { key: "page", header: "Page", render: (r) => <Trunc text={r.page} /> },
  { key: "sessions", header: "Sessions", align: "right" },
  { key: "score", header: "Score", align: "right" },
];

function StatusPanel({ title, body, loading = false, actions = null }) {
  return (
    <Panel title={title} subtitle={body} actions={actions}>
      {loading ? (
        <>
          <Skeleton variant="rectangular" height={72} sx={{ mb: 1.5 }} />
          <Skeleton variant="rectangular" height={160} />
        </>
      ) : null}
    </Panel>
  );
}

function Funnel({ funnel }) {
  return (
    <Panel title="Funnel" subtitle="Sessions → ATC → Checkout → Orders">
      <div style={{ display: "grid", gap: 10 }}>
        {funnel.steps.map((s) => (
          <div key={s.key} style={{ display: "grid", gridTemplateColumns: "90px 1fr 90px", alignItems: "center", gap: 12 }}>
            <span style={{ color: "var(--dz-text-2)", fontSize: 13 }}>{s.label}</span>
            <div style={{ background: "var(--dz-sunk)", borderRadius: 6, height: 22, overflow: "hidden" }}>
              <div style={{ width: `${s.widthPct}%`, height: "100%", background: "var(--dz-accent-line)" }} />
            </div>
            <span style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{s.count}</span>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 16 }}>
        <MetricGrid columns={3} ariaLabel="Funnel rates">
          {funnel.rates.map((r) => (
            <MetricCell key={r.key} label={r.label} value={r.value} />
          ))}
        </MetricGrid>
      </div>
    </Panel>
  );
}

function StorePerformance({ sp }) {
  if (!sp) {
    return (
      <Panel title="Current Store Performance">
        <div className="dz-tbl-empty">Performance score unavailable</div>
      </Panel>
    );
  }
  return (
    <Panel title="Current Store Performance" subtitle={sp.sourceLabel}>
      <MetricGrid columns={2} ariaLabel="PageSpeed">
        <MetricCell
          label="Performance score"
          value={sp.hasScore ? sp.score : "Unavailable"}
          hint={sp.hasScore ? sp.summary : sp.unavailableNote}
        />
        <MetricCell label="Pages evaluated" value={String(sp.pagesEvaluated)} hint={`${sp.pagesSucceeded} successful`} />
      </MetricGrid>
      <DataTable columns={psiColumns} rows={sp.pages} getRowKey={(r) => r.rank} ariaLabel="PageSpeed pages" dense emptyLabel="No pages evaluated" />
    </Panel>
  );
}

export default function BrandSnapshotPage({ brandKey }) {
  const { state, snapshot, message, timedOut, refetch } = useBrandSnapshot(brandKey);
  const exportRef = useRef(null);
  const [exporting, setExporting] = useState(false);
  const currency = resolveBrandCurrency(brandKey);
  const vm = useMemo(
    () => (state === "ready" ? buildViewModel(snapshot, { brandName: brandKey, currency }) : null),
    [state, snapshot, brandKey, currency],
  );

  const onDownload = async () => {
    if (!canDownload(state) || exporting) return;
    setExporting(true);
    try {
      await exportNodeToJpg(exportRef.current, snapshotFilename(brandKey, snapshot?.period));
    } catch {
      toast.error("Couldn't create the JPG. Please try again.");
    } finally {
      setExporting(false);
    }
  };

  const header = (
    <PageHeader
      title="Brand Snapshot"
      description="The baseline snapshot generated after onboarding, covering the first 30 days of data. It is not today's performance."
      meta={
        vm
          ? [
              `Period: ${vm.period}`,
              <Tag key="b">Baseline snapshot</Tag>,
              vm.periodDays ? <Tag key="d">{vm.periodDays}-day period</Tag> : null,
              `Generated ${vm.generatedAt}`,
            ]
          : []
      }
      actions={
        canDownload(state) ? (
          <Button variant="outlined" size="small" startIcon={<Download size={16} />} onClick={onDownload} disabled={exporting}>
            {exporting ? "Preparing…" : "Download JPG"}
          </Button>
        ) : null
      }
    />
  );

  let body;
  if (state === "loading") {
    body = <StatusPanel title="Loading Brand Snapshot…" loading />;
  } else if (state === "queued") {
    body = (
      <StatusPanel
        title="Your Brand Snapshot is being prepared"
        body={timedOut ? "This is taking longer than usual. Check back in a little while." : "It will appear here automatically."}
        loading={!timedOut}
        actions={timedOut ? <Button size="small" onClick={refetch}>Check again</Button> : null}
      />
    );
  } else if (state === "generating") {
    body = (
      <StatusPanel
        title="Generating your Brand Snapshot…"
        body={timedOut ? "This is taking longer than usual. Check back in a little while." : "This usually takes a few minutes."}
        loading={!timedOut}
        actions={timedOut ? <Button size="small" onClick={refetch}>Check again</Button> : null}
      />
    );
  } else if (state === "failed") {
    body = (
      <StatusPanel
        title={message}
        body="Please try again later or contact support if this keeps happening."
        actions={<Button size="small" onClick={refetch}>Check again</Button>}
      />
    );
  } else if (state === "empty") {
    body = <StatusPanel title="Your Brand Snapshot isn't ready yet" body="It is created after onboarding finishes. Check back soon." actions={<Button size="small" onClick={refetch}>Check again</Button>} />;
  } else if (state === "unauthorized") {
    body = <StatusPanel title="You don't have access to the Brand Snapshot" />;
  } else if (state === "error") {
    body = (
      <StatusPanel
        title="Couldn't load the Brand Snapshot"
        body="Something went wrong. Please try again."
        actions={<Button size="small" onClick={refetch}>Try again</Button>}
      />
    );
  } else {
    body = (
      <div style={{ display: "grid", gap: 16 }}>
        <Panel flush>
          <MetricGrid columns={3} ariaLabel="Key metrics">
            {vm.kpis.map((k) => (
              <MetricCell key={k.key} label={k.label} value={k.value} />
            ))}
          </MetricGrid>
        </Panel>
        <Funnel funnel={vm.funnel} />
        <Panel title="Top 5 UTM Sources by Revenue" flush>
          <DataTable columns={utmColumns} rows={vm.utm.top} getRowKey={(r) => r.rank} ariaLabel="Top UTM sources" dense emptyLabel="No UTM data in this period" />
        </Panel>
        <Panel
          title="Weakest 5 UTM Sources by CVR"
          subtitle={vm.utm.minSessions ? `Sources with at least ${vm.utm.minSessions} sessions` : undefined}
          flush
        >
          <DataTable columns={utmColumns} rows={vm.utm.weakest} getRowKey={(r) => r.rank} ariaLabel="Weakest UTM sources" dense emptyLabel="No sources met the minimum session threshold" />
        </Panel>
        <Panel title="Top 10 Products by Revenue" flush>
          <DataTable columns={productColumns} rows={vm.products} getRowKey={(r) => r.rank} ariaLabel="Top products" dense emptyLabel="No product sales in this period" />
        </Panel>
        <Panel title={vm.pagesTitle} flush>
          <DataTable columns={pageColumns} rows={vm.pages} getRowKey={(r) => r.rank} ariaLabel="Top pages" dense emptyLabel="No page data in this period" />
        </Panel>
        <StorePerformance sp={vm.storePerformance} />
        {/* Dedicated export node: fixed canvas, parked off-screen, no app chrome. */}
        <div aria-hidden="true" style={{ position: "fixed", left: -10000, top: 0, pointerEvents: "none" }}>
          <SnapshotExportCard ref={exportRef} vm={vm} />
        </div>
      </div>
    );
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {header}
      {body}
    </div>
  );
}
