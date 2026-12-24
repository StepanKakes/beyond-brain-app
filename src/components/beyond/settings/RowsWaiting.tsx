import PixelField, { Px } from '../bits/PixelField';

/** Řádky nastavení, než přijdou data. */
export function RowsWaiting({ rows = 2, control = false }: { rows?: number; control?: boolean }) {
  return (
    <PixelField>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="bb-sr">
          <div className="bb-sr__l bb-sr__wait">
            <Px w={[107, 143, 89, 125][i % 4]} />
            <Px w={[221, 179, 251, 197][i % 4]} h={5} />
          </div>
          {control && <Px w={77} h={23} />}
        </div>
      ))}
    </PixelField>
  );
}
