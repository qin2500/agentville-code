import { T } from "gt-react";

/** The address was not one the browser opens (javascript:, file:, data:, or incomplete). */
export function AddressRefused() {
  return (
    <p role="alert" className="px-2 py-1">
      <T>Enter a web address or search term.</T>
    </p>
  );
}
