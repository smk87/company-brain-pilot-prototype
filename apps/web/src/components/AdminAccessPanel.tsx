import type { UserProfile } from '@company-brain/shared';

const STANDARD_GROUPS = ['Everyone', 'Ops', 'Finance'] as const;

export interface AdminAccessPanelProps {
  actorUser: UserProfile;
  users: UserProfile[];
  updatingUserId: string | null;
  statusMessage: string | null;
  errorMessage: string | null;
  onToggleGroup: (targetUser: UserProfile, group: string) => void;
}

const collectAvailableGroups = (users: UserProfile[]): string[] => {
  const seen = new Set<string>(STANDARD_GROUPS);
  for (const user of users) {
    for (const group of user.access_groups) {
      seen.add(group);
    }
  }
  return Array.from(seen);
};

export const AdminAccessPanel = ({
  actorUser,
  users,
  updatingUserId,
  statusMessage,
  errorMessage,
  onToggleGroup,
}: AdminAccessPanelProps) => {
  const availableGroups = collectAvailableGroups(users);

  return (
    <section className="card admin-card" aria-label="Admin Access Management">
      <div className="section-header">
        <div>
          <h2>Admin Access Management</h2>
          <p className="muted">
            Signed in as Admin <strong>{actorUser.name}</strong>. Group changes take
            effect immediately on the next query.
          </p>
        </div>
        <span className="badge role-badge role-admin">Admin Only</span>
      </div>

      {statusMessage ? (
        <p className="admin-feedback admin-success" role="status">
          {statusMessage}
        </p>
      ) : null}
      {errorMessage ? (
        <p className="admin-feedback admin-error" role="alert">
          {errorMessage}
        </p>
      ) : null}

      <div className="admin-table-wrap">
        <table className="admin-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Access Groups</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => {
              const isBusy = updatingUserId === user.user_id;
              return (
                <tr key={user.user_id}>
                  <td>
                    <div className="admin-user-cell">
                      <strong>{user.name}</strong>
                      <span className="muted">{user.title}</span>
                    </div>
                  </td>
                  <td>
                    <span
                      className={`badge role-badge ${user.role === 'Admin' ? 'role-admin' : 'role-member'}`}
                    >
                      {user.role}
                    </span>
                  </td>
                  <td>
                    <div className="toggle-group-list">
                      {availableGroups.map((group) => {
                        const enabled = user.access_groups.includes(group);
                        return (
                          <button
                            key={group}
                            type="button"
                            aria-pressed={enabled}
                            disabled={isBusy}
                            className={`toggle-pill ${enabled ? 'toggle-pill-active' : ''}`}
                            onClick={() => {
                              onToggleGroup(user, group);
                            }}
                          >
                            {enabled ? `✓ ${group}` : `+ ${group}`}
                          </button>
                        );
                      })}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};
