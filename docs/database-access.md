# Accessing MySQL and Redis from the host

The `nomad_mysql` and `nomad_redis` containers do **not** publish ports on the host. The admin container reaches
them over the internal Docker network (`project-nomad_default`), so nothing on the host needs ports `3306` or
`6379`. Keeping them unpublished avoids clashes with other databases on the same machine and keeps the database
off the local network.

The commands below use `$NOMAD_DIR` for the install directory:

| Platform | Install directory |
|---|---|
| Linux | `/opt/project-nomad` |
| macOS | a `project-nomad` folder next to the git checkout (or `$NOMAD_INSTALL_DIR` if you set it) |

On Linux, prefix the `docker` commands with `sudo` if your user is not in the `docker` group.

## Credentials

The installer generates random passwords and writes them into `$NOMAD_DIR/compose.yml`:

```bash
grep -E 'MYSQL_(ROOT_)?PASSWORD|MYSQL_USER|MYSQL_DATABASE' "$NOMAD_DIR/compose.yml"
```

| Setting | Value |
|---|---|
| Database | `nomad` |
| User | `nomad_user` (password: `MYSQL_PASSWORD`) |
| Root | `root` (password: `MYSQL_ROOT_PASSWORD`) |

## Option 1: MySQL shell inside the container

No port needed. Good for quick queries.

```bash
docker exec -it nomad_mysql mysql -u nomad_user -p nomad
```

Redis works the same way:

```bash
docker exec -it nomad_redis redis-cli
```

## Option 2: temporary port for a GUI client (TablePlus, DBeaver, MySQL Workbench…)

Start a small forwarder on the NOMAD network. It listens on `127.0.0.1:3307` (only this machine) and stops when
you press `Ctrl+C`:

```bash
docker run --rm -p 127.0.0.1:3307:3306 --network project-nomad_default \
  alpine/socat tcp-listen:3306,fork,reuseaddr tcp-connect:mysql:3306
```

Then connect your client to host `127.0.0.1`, port `3307`, with the credentials above. Pick another host port if
`3307` is also in use. For Redis, swap the ports and the target: `-p 127.0.0.1:6380:6379` and
`tcp-listen:6379,fork,reuseaddr tcp-connect:redis:6379`.

## Backup and restore

Dump the database to a file on the host:

```bash
docker exec nomad_mysql sh -c 'exec mysqldump -u root -p"$MYSQL_ROOT_PASSWORD" --single-transaction nomad' \
  > nomad-backup.sql
```

Restore it:

```bash
docker exec -i nomad_mysql sh -c 'exec mysql -u root -p"$MYSQL_ROOT_PASSWORD" nomad' < nomad-backup.sql
```

## Why not publish the port in `compose.yml`?

You can, but the installer and `update_nomad.sh` may overwrite `compose.yml`, and a fixed host port fails to start
when another service already uses it (`Bind for 0.0.0.0:3306 failed: port is already allocated`). If you still want
a permanent port, bind it to localhost on a free port, for example `"127.0.0.1:3307:3306"`.
