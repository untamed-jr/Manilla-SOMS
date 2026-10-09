import { Link } from 'react-router-dom';
import type { FolderListItem } from '@manila/shared';
import { formatDate } from '../format.ts';
import { FolderMenu } from './FolderMenu.tsx';

export const itemCountText = (n: number) => (n === 0 ? 'Empty' : `${n} ${n === 1 ? 'item' : 'items'}`);

type Props = {
  folder: FolderListItem;
  /** Archive or Restore. */
  canEdit: boolean;
  canRename: boolean;
  canDelete: boolean;
  onRename: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
};

/** One manila folder in a drawer: the tab carries the name, the body says what is inside. It lifts when hovered. */
export function FolderTab({ folder, canEdit, canRename, canDelete, onRename, onToggleArchive, onDelete }: Props) {
  return (
    <li className="folder">
      <Link to={`/folders/${folder.id}`} className="folder__link">
        <span className="folder__tab">{folder.title}</span>
        <span className="folder__body">
          <span className="folder__count">{itemCountText(folder.itemCount)}</span>
          {folder.lastFiledOn && <span className="folder__filed">Last filed {formatDate(folder.lastFiledOn)}</span>}
          {folder.archived && <span className="tag">Archived</span>}
        </span>
      </Link>
      <FolderMenu
        folderTitle={folder.title}
        archived={folder.archived}
        canEdit={canEdit}
        canRename={canRename}
        canDelete={canDelete && folder.itemCount === 0}
        onRename={onRename}
        onToggleArchive={onToggleArchive}
        onDelete={onDelete}
      />
    </li>
  );
}
