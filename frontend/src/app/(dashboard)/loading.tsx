// Shown the moment a menu item is tapped, while that page's code loads.
export default function Loading() {
  return (
    <div className="flex h-full items-center justify-center bg-gray-50" role="status" aria-label="Opening">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-red-200 border-t-red-700" />
    </div>
  );
}
