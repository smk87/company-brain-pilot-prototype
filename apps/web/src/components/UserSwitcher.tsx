import type { UserProfile } from '@company-brain/shared';

export interface UserSwitcherProps {
  users: UserProfile[];
  activeUser: UserProfile | null;
  onSelectUser: (userId: string) => void;
}

export const UserSwitcher = ({
  users,
  activeUser,
  onSelectUser,
}: UserSwitcherProps) => (
  <section className="card switcher-card" aria-label="Active User Switcher">
    <div className="section-header">
      <div>
        <h2>Active User Context</h2>
        <p className="muted">
          Switch seeded Cedarline employees to test live access-group filtering and role
          permissions.
        </p>
      </div>
      {activeUser ? (
        <div className="active-summary" data-testid="active-user-summary">
          <span
            className={`badge role-badge ${activeUser.role === 'Admin' ? 'role-admin' : 'role-member'}`}
          >
            {activeUser.role}
          </span>
          <div className="group-pills">
            {activeUser.access_groups.length > 0 ? (
              activeUser.access_groups.map((group) => (
                <span key={group} className="pill group-pill">
                  {group}
                </span>
              ))
            ) : (
              <span className="pill pill-muted">No groups</span>
            )}
          </div>
        </div>
      ) : null}
    </div>

    {users.length === 0 ? (
      <p className="empty-state">
        No users loaded. Configure <code>GOOGLE_DRIVE_FOLDER_ID</code> and{' '}
        <code>GOOGLE_DRIVE_API_KEY</code> in <code>.env</code> for your shared Drive
        folder, then click <strong>Sync Drive</strong>.
      </p>
    ) : (
      <div className="user-grid" role="radiogroup" aria-label="Select user">
        {users.map((user) => {
          const isSelected = activeUser?.user_id === user.user_id;
          return (
            <button
              key={user.user_id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              className={`user-card ${isSelected ? 'user-card-selected' : ''}`}
              onClick={() => {
                onSelectUser(user.user_id);
              }}
            >
              <div className="user-card-top">
                <strong>{user.name}</strong>
                <span
                  className={`badge role-badge ${user.role === 'Admin' ? 'role-admin' : 'role-member'}`}
                >
                  {user.role}
                </span>
              </div>
              <span className="user-title">{user.title}</span>
              <div className="group-pills">
                {user.access_groups.length > 0 ? (
                  user.access_groups.map((group) => (
                    <span key={group} className="pill group-pill">
                      {group}
                    </span>
                  ))
                ) : (
                  <span className="pill pill-muted">No groups</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    )}
  </section>
);
