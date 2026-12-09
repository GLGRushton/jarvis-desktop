import { ICON_PATHS, type IconName } from "./paths.ts";

/** Decorative by default: the word beside it carries the meaning. Pass `label` for an icon alone. */
export function Icon(props: { name: IconName; label?: string }) {
  const named = props.label !== undefined;
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.75"
      stroke-linecap="round"
      stroke-linejoin="round"
      role={named ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={named ? undefined : "true"}
    >
      <path d={ICON_PATHS[props.name]} />
    </svg>
  );
}
