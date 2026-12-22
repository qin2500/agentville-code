export function ArtifactFrame({
  title,
  source,
}: {
  title: string;
  source: { src: string } | { srcDoc: string };
}) {
  // Never grant a snapshot the application's origin.
  return (
    <iframe
      className="min-h-0 flex-1 bg-white"
      title={title}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      {...("src" in source ? { src: source.src } : { srcDoc: source.srcDoc })}
    />
  );
}
