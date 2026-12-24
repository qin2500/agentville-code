import { T } from "gt-react";
import { Button } from "../../components/ui/button";
import { ensureLocalApi } from "../../localApi";
import { webUrl } from "./model";

/** What Chromium reports when the page itself didn't load. */
export interface LoadFailure {
  readonly url: string;
  readonly code: number;
  /** Chromium's own word for it, such as ERR_CONNECTION_REFUSED. */
  readonly name: string;
  /** Counts the failures of this tab. */
  readonly count: number;
}

function Reason({ code }: { code: number }) {
  // Chromium keeps -200 to -299 for certificates.
  if (code <= -200 && code > -300)
    return <T>The site's certificate isn't valid, so the connection wouldn't be safe.</T>;
  switch (code) {
    case -105: // ERR_NAME_NOT_RESOLVED
    case -137: // ERR_NAME_RESOLUTION_FAILED
      return <T>The address can't be found. Check that it is spelled correctly.</T>;
    case -102: // ERR_CONNECTION_REFUSED
      return <T>The connection was refused. The server may not be running.</T>;
    case -106: // ERR_INTERNET_DISCONNECTED
      return <T>There is no network connection.</T>;
    case -7: // ERR_TIMED_OUT
    case -118: // ERR_CONNECTION_TIMED_OUT
      return <T>The site took too long to answer.</T>;
    case -100: // ERR_CONNECTION_CLOSED
    case -101: // ERR_CONNECTION_RESET
    case -324: // ERR_EMPTY_RESPONSE
      return <T>The connection was cut off before the page arrived.</T>;
    case -107: // ERR_SSL_PROTOCOL_ERROR
    case -113: // ERR_SSL_VERSION_OR_CIPHER_MISMATCH
      return <T>The site didn't offer a secure connection.</T>;
    default:
      return <T>Something went wrong while the page was loading.</T>;
  }
}

/** Lies over the desktop view, which shows nothing of its own when a page can't load. */
export function LoadFailed({
  failure,
  loading,
  onRetry,
}: {
  failure: LoadFailure;
  loading: boolean;
  onRetry: () => void;
}) {
  return (
    <div className="scrollbar-gutter-both absolute inset-0 overflow-y-auto bg-background">
      <div className="mx-auto flex max-w-xl flex-col items-start gap-3 px-6 py-12">
        {/* A new one each time, so that a screen reader also says a second failure. */}
        <div key={failure.count} role="alert" className="flex flex-col gap-3">
          <h2 className="font-semibold text-lg">
            <T>This page didn't load</T>
          </h2>
          <p>
            <Reason code={failure.code} />
          </p>
          <p className="break-all text-muted-foreground">{failure.url}</p>
        </div>
        <p className="text-muted-foreground text-xs">{failure.name || failure.code}</p>
        <div className="flex flex-wrap gap-2 pt-2">
          {/* Not `disabled` while it loads: that would drop the keyboard's focus. */}
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-disabled={loading}
            onClick={() => {
              if (!loading) onRetry();
            }}
          >
            <T>Try again</T>
          </Button>
          {webUrl(failure.url) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void ensureLocalApi().shell.openExternal(failure.url)}
            >
              <T>Open in your own browser</T>
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
