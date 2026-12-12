import type { PageMeta } from "@/lib/admin-api";
import { AddConfigCard, ConfigCard } from "./ConfigCard";
import type { StaffSurface } from "@/lib/staff-surface";

/**
 * One target page's configurations: its cards, and the card that adds another.
 *
 * Every target in SEO LISTINGS — a listing, a category, a subcategory, an area — is the same shape
 * once it has been chosen, so it is rendered by one component rather than three nearly-identical
 * blocks. That also means a change to how a target reads happens once.
 *
 * `entityId` reaches the API as the configuration's key, and `path` is what the save refreshes:
 * an override is addressed by the entity's id, and an id is not a route, so the screen that knows
 * the slug has to send it along.
 */
export function TargetBlock({
  surface,
  label,
  path,
  entityType,
  entityId,
  configs,
  effectiveIds,
  mayEdit,
}: {
  surface: StaffSurface;
  label: string;
  path: string;
  entityType: string;
  entityId: number;
  configs: PageMeta[];
  effectiveIds: ReadonlySet<number>;
  mayEdit: boolean;
}) {
  return (
    <div className="mb-4">
      <h5 className="font-size-15 mb-1">{label}</h5>
      <p className="text-muted font-size-12 mb-3">{path}</p>

      {configs.map((meta) => (
        <ConfigCard
          surface={surface}
          key={meta.id}
          meta={meta}
          entityType={entityType}
          entityKey={String(entityId)}
          publicPath={path}
          effective={effectiveIds.has(meta.id)}
        />
      ))}

      {mayEdit ? (
        <AddConfigCard
          surface={surface}
          entityType={entityType}
          entityKey={String(entityId)}
          publicPath={path}
          pageHasLive={configs.some((m) => m.isActive)}
          label={label}
        />
      ) : null}
    </div>
  );
}
