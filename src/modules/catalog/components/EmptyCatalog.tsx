type EmptyCatalogProps = {
  children?: React.ReactNode;
  title: string;
  message: string;
};

export function EmptyCatalog({ title, message, children }: EmptyCatalogProps) {
  return (
    <section className="rounded-lg border border-dashed border-zinc-300 bg-white p-4 text-center sm:p-8">
      <h2 className="text-lg font-semibold text-zinc-950">{title}</h2>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-zinc-600">
        {message}
      </p>
      {children}
    </section>
  );
}
