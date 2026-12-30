import { Suspense, lazy } from "react";
import { EmptyStateCard, SectionFallback } from "./shared/RouteUi.jsx";

const BrandSnapshotPage = lazy(() => import("../pages/BrandSnapshot/BrandSnapshotPage.jsx"));

export default function BrandSnapshotRouteContainer({ hasBrand, activeBrandKey }) {
  if (!hasBrand) {
    return <EmptyStateCard message="Select a brand to view its Brand Snapshot." />;
  }
  return (
    <Suspense fallback={<SectionFallback count={3} height={220} />}>
      <BrandSnapshotPage brandKey={activeBrandKey} />
    </Suspense>
  );
}
