import { toolTitle } from '../../../nastroje';
import { Trash2 } from '../icons';
import { Switch } from '../ui';
import Dialog from '../ui/Dialog';

/** Co chat smí bez ptaní: buď všechno, nebo jen nástroje ze seznamu. */
export default function PermissionsSheet({
  entries,
  bypass,
  onBypass,
  onRemove,
  onClose,
}: {
  entries: string[];
  bypass: boolean;
  onBypass: () => void;
  onRemove: (entry: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog title="Oprávnění chatu" onClose={onClose}>
      <div className="bb-perm">
        <div className="bb-perm__row">
          <span className="bb-perm__l">
            <b>Pracovat bez ptaní</b>
            <small>Chat použije jakýkoli nástroj sám, i ten, který něco mění nebo odesílá</small>
          </span>
          <Switch on={bypass} onChange={onBypass} label="Pracovat bez ptaní" />
        </div>
      </div>

      <div className="bb-perm" data-off={bypass ? '' : undefined}>
        <p className="bb-perm__h">Povolené nástroje</p>
        {entries.length === 0 && (
          <p className="bb-dialog__text">Zatím žádný. Když si chat o nástroj řekne, vyber Vždy povolit a objeví se tady</p>
        )}
        {entries.map((entry) => {
          const { title, sub } = toolTitle(entry);
          return (
            <div key={entry} className="bb-perm__row" title={entry}>
              <span className="bb-perm__l">
                <b>{title}</b>
                {sub && <small>{sub}</small>}
              </span>
              <button type="button" className="bb-ib" onClick={() => onRemove(entry)} aria-label={`Přestat povolovat: ${title}`}>
                <Trash2 size={16} strokeWidth={1.8} />
              </button>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}
