import { screenAttributes } from "@/lib/ha/strip-placing";
import type { HaState } from "@/lib/home/ha-client";
import type { HAEntity } from "@/types/home-assistant";

/**
 * A state as the screens read it, from the poll (family-states) and from the
 * live connection alike. A person, a tracker, a zone or a geo_location keeps
 * its name and nothing else; every other entity loses whatever places it
 * (lib/ha/strip-placing.ts). No coordinates leave the server on either way.
 */
export function toScreenEntity(state: HaState): HAEntity {
  const domain = state.entity_id.split(".")[0];
  const friendlyName = state.attributes.friendly_name;
  const name =
    typeof friendlyName === "string" && friendlyName
      ? friendlyName
      : (state.entity_id.split(".")[1] ?? "").replace(/_/g, " ");
  const attributes = screenAttributes(domain, state.attributes) as HAEntity["attributes"];
  return {
    entity_id: state.entity_id,
    domain,
    name,
    state: state.state,
    attributes,
    last_changed: state.last_changed ?? "",
  };
}
