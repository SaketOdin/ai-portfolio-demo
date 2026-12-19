import Link from "next/link";

export default function NotFound() {
  return (
    <div className="space-y-3 py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="text-muted">That page does not exist.</p>
      <Link href="/" className="text-accent underline underline-offset-2">
        Back to the home page
      </Link>
    </div>
  );
}
