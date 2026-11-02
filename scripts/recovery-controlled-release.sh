#!/usr/bin/env bash
# Explicit operator tooling. Never called by automatic CD.
set -Eeuo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin:/usr/local/bin
unset PYTHONPATH PYTHONHOME BASH_ENV ENV CDPATH
operator_python=/usr/bin/python3
if [[ ! -x "$operator_python" ]]; then
  operator_python=/usr/local/bin/python3
fi
exec /usr/bin/env -i PATH="$PATH" "$operator_python" -I - "$@" <<'PY'
"""Explicit root-only recovery-controlled operator, separate from automatic CD.

Install this script and recovery_release_plan.py in a root-owned tooling
directory. Provision /var/lib/ckc-recovery/source.git independently with the exact
reviewed commits. Import plan.json, receipt.json and CHECKS/*.json into input/.
No receipt, including a valid rehearsal receipt, grants activation authority.
"""
import argparse
import fcntl
import hashlib
import importlib.util
import json
import os
import re
from pathlib import Path
import stat
import shutil
import signal
import shlex
import subprocess
import sys
import tarfile
import time
from datetime import datetime, timezone

ROOT = Path('/var/lib/ckc-recovery')
PENDING_MARKER = ROOT / 'activation-pending.json'
TOOL = Path('/opt/ckc-recovery-tooling/scripts/recovery_release_plan.py')
OPERATOR = TOOL.with_name('recovery-controlled-release.sh')
APP = Path('/opt/ckc')
PRE = 'fad70ddcd053b29f3bebcd4e4485e69707088bdb'
POST = '7748c2a2cb2333406a9d5c1a7a099024b0e9e6eb'
LOCK = Path('/run/lock/alphatrade-deploy.lock')
COLLECTOR = TOOL.with_name('recovery_writer_fence.py')
MAINTENANCE = 'ckc-recovery-maintenance'
PROJECT = 'ckc'
INGRESS = 'http://127.0.0.1:8081'
NGINX = None  # Derived from the exact approved candidate's nginx/Dockerfile.
STATE_FILE = None
MIRROR_LOCKS = []
SYSTEM_UNIT_DIR = Path('/etc/systemd/system')
RUNTIME_UNIT_DIR = Path('/run/systemd/system')
HOST_JOBS = ('backup-health', 'backup-restore-drill', 'backup-verify', 'media-backup',
             'media-reconcile', 'neon-mirror', 'neon-publisher-refresh',
             'postgres-archive', 'postgres-warm-copy', 'recovery-controller',
             'storage-health', 'storage-maintenance')
HISTORICAL_UNITS = {'alphatrade-hotfix-backup-20261019.service',
                    'alphatrade-hotfix-checkpoint-20261019.service'}
HOST_WRITER_REFERENCES = ('/opt/ckc', '/etc/ckc', '/var/lib/ckc', 'alphatrade',
                          'neon-mirror', 'rustfs', 'database_url', 'auth_database_url')
HOST_UNIT_PROPERTIES = (
    'FragmentPath', 'DropInPaths', 'ExecCondition', 'ExecStartPre', 'ExecStart',
    'ExecStartPost', 'ExecReload', 'ExecStop', 'ExecStopPost', 'Environment',
    'EnvironmentFiles', 'WorkingDirectory', 'RootDirectory', 'RootImage',
    'StateDirectory', 'RuntimeDirectory', 'CacheDirectory', 'LogsDirectory',
    'ConfigurationDirectory', 'ReadWritePaths', 'ReadOnlyPaths', 'InaccessiblePaths',
    'BindPaths', 'BindReadOnlyPaths',
)
DOCKER_BOOT_GUARD_DROPIN = Path(
    '/etc/systemd/system/docker.service.d/90-alphatrade-neon-publisher.conf')
DOCKER_BOOT_GUARD_FRAGMENT = Path('/usr/lib/systemd/system/docker.service')
DOCKER_BOOT_GUARD_RUNTIME = Path('/etc/ckc-neon-mirror/publisher-runtime.py')
DOCKER_BOOT_GUARD_DIGEST = Path('/etc/ckc-neon-mirror/publisher-runtime.sha256')
DOCKER_BOOT_GUARD_CONFIG = Path('/etc/ckc-neon-mirror/publisher.json')
# This reviewed, root-owned pre-daemon helper only restores the Neon publisher
# firewall policy; the exact installed source was reviewed at 7036b7667ede.
DOCKER_BOOT_GUARD_SHA256 = 'b3fc046588555758e4a5db55ce91347b3cb5cd6005228ef7ecb17235351b82df'
DOCKER_BOOT_GUARD_EXECSTART = [
    '/usr/bin/dockerd', '-H', 'fd://', '--containerd=/run/containerd/containerd.sock']
STEPS = '''Operator phases: build, prepare, validate, activate, resume.
build reads input/build-request.json (action BUILD_IMMUTABLE_RELEASE_INPUTS,
profile_version and approved_candidate_sha); emits build-SHA/build.json before any plan or rehearsal.
prepare binds the reviewed plan to these exact IDs without rebuilding.
validate requires the full measured forward-only rehearsal.
resume continues a prior activation only from either its exact fenced state
(public maintenance, app containers stopped and loopback DB) or the exact original
pre-fence container/restart-policy/listener snapshot at the reviewed pre-schema.
In the latter case, it re-establishes the fence under both locks before migration.
It preserves the prior marker before binding the exact new reviewed plan; it never
clears a pending activation. Saved host-unit definitions are checked and retained.
The schema-074 profile requires complete isolated evidence and a protected
069-to-074 continuation with fresh recovery evidence and live writer fencing.
Activate performs fencing and activation in one lock-holding process. Any failure
after maintenance starts retains the lock and maintenance until operator review.
Activation requirements and sequence:
1. Authenticate root-owned rehearsal outputs against plan-contract.json, exact
   archive SHAs, image IDs, Recovery Point metadata for deployed fad70/058, and
   measured forward migration, compatible fallback, 503, writer fence, security
   and data-preservation cases. Restore is untested and never executed here.
2. Take exclusive release/deployment/maintenance locks and revalidate identities.
   Preserve .env, release artifacts and previous PWA static assets before switching.
3. Inventory all ckc containers/oneoffs and host jobs, DB published/Neon proxy
   paths and RustFS external mutators. Exclude l4l and every unrelated project.
4. Install separate isolated nginx 503 maintenance config on local 8081; verify
   public/auth/API 503. Fence app/auth/all three workers, health-monitor, vector,
   grafana, all oneoffs, maintenance jobs, Neon and storage paths. Stop RustFS.
5. Prove all others stopped and no foreign DB clients; terminate old sessions,
   recheck, then and only then restart DB and verify exclusive writer ownership.
6. Run the migration checker and profile-bound 059..target migration commands
   with pinned images. Never run the automatic deployment wrapper to bypass policy.
7. Only after all gates switch immutable sources/images. On failure retain 503
   and all writers fenced until root review. The old fad fallback is permitted
   ONLY while DB is still exactly 058. After schema change, only the exact plan-bound
   fallback image with the matching target schema and permission registry may
   write; otherwise all writers stay off. No database restore or automatic
   application rollback is performed.
8. Database restore is NOT implemented. Only the explicit root-reviewed
   forward_only_no_database_restore plan mode is accepted. Retain the verified
   Recovery Point; acknowledge restore is untested. Never rotate token epochs,
   downgrade, stamp, or restore data. Parent owns rehearsal and live activation.
'''

def require(value, message):
    if not value:
        raise ValueError(message)

def protected(path, directory=False):
    """Check every ancestor, rejecting symlinks and writable trust boundaries."""
    for part in (path, *path.parents):
        info = part.lstat()
        require(not stat.S_ISLNK(info.st_mode), f'symlink forbidden: {part}')
        sticky_lock_directory = part == Path('/run/lock') and info.st_mode & stat.S_ISVTX
        require(info.st_uid == 0 and (not info.st_mode & 0o022 or sticky_lock_directory),
                f'root ownership/protected mode required: {part}')
    require(path.is_dir() if directory else path.is_file(), f'wrong file type: {path}')
    return path

def run(*args):
    return subprocess.run(args, check=True, stdin=subprocess.DEVNULL,
                          capture_output=True, text=True).stdout.strip()

def verify_candidate_migration_image(plan, prepared):
    """Inspect the exact plan-bound migration image without database access."""
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    require(spec is not None and spec.loader is not None, 'recovery validator unavailable')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    sources = prepared.get('sources') if type(prepared) is dict else None
    candidate = sources.get('candidate') if type(sources) is dict else None
    images = candidate.get('images') if type(candidate) is dict else None
    require(type(images) is dict, 'prepared candidate images missing')
    image = images.get('migrate')
    command = module.migration_image_probe_command(plan, image)
    try:
        config = json.loads(run('docker', 'image', 'inspect', '--format', '{{json .Config}}', image),
                            object_pairs_hook=module._unique_object)
    except (ValueError, UnicodeError, RecursionError) as exc:
        raise ValueError('invalid migration image configuration') from exc
    module.validate_migration_image_config(config)
    module.validate_migration_image_graph(plan, run(*command))

def load_json(path, validator):
    protected(path)
    if path.is_relative_to(ROOT / 'input'):
        require(stat.S_IMODE(path.stat().st_mode) == 0o600, 'operator input must be mode 0600')
    require(path.stat().st_size <= validator.MAX_BYTES, 'oversized JSON input')
    return json.loads(path.read_bytes(), object_pairs_hook=validator._unique_object)

def read_protected(path):
    protected(path)
    if path.is_relative_to(ROOT / 'input'):
        require(stat.S_IMODE(path.stat().st_mode) == 0o600, 'operator input must be mode 0600')
    require(path.stat().st_size <= 262144, 'oversized operator input')
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, 'duplicate operator JSON field')
            result[key] = value
        return result
    return json.loads(path.read_bytes(), object_pairs_hook=unique)

def canonical(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                     allow_nan=False).encode()).hexdigest()

def runtime_state():
    return read_protected(STATE_FILE) if STATE_FILE and STATE_FILE.exists() else {}

def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def systemd_property_values(name):
    output = run('systemctl', 'show', name,
                 *('--property=' + key for key in HOST_UNIT_PROPERTIES))
    # systemctl omits properties whose value is empty on this host's systemd.
    # Default those optional values to empty; required Docker command/drop-in
    # fields are validated separately and cannot pass by omission.
    values = {key: '' for key in HOST_UNIT_PROPERTIES}
    for line in output.splitlines():
        key, separator, value = line.partition('=')
        if separator and key in HOST_UNIT_PROPERTIES:
            values[key] = value
    return values

def host_unit_references_application(value):
    lowered = value.lower()
    return any(marker.lower() in lowered for marker in HOST_WRITER_REFERENCES)

def uninstantiated_systemd_template(name):
    # A template definition such as autovt@.service is not a running unit.
    # Concrete instances (for example autovt@tty1.service) remain inspected.
    return re.search(r'@\.[^.]+$', name) is not None

def systemd_exec_argvs(value):
    try:
        return [shlex.split(command.strip())
                for command in re.findall(r'argv\[\]=([^;}]+)', value)]
    except ValueError:
        return []

def systemd_exec_paths(value):
    return [path.strip() for path in re.findall(r'path=([^;}]+)', value)]

def expected_docker_boot_guard_dropin():
    return (b'# Owned Neon publisher guard; preserve existing Docker pre-start commands.\n'
            b'[Unit]\nAfter=netfilter-persistent.service\n[Service]\nExecStartPre='
            + ('/usr/bin/python3 ' + str(DOCKER_BOOT_GUARD_RUNTIME) +
               ' --restore-firewall --config ' + str(DOCKER_BOOT_GUARD_CONFIG) + '\n').encode())

def docker_boot_guard_is_safe(properties):
    expected_argv = ['/usr/bin/python3', str(DOCKER_BOOT_GUARD_RUNTIME),
                     '--restore-firewall', '--config', str(DOCKER_BOOT_GUARD_CONFIG)]
    if (properties.get('FragmentPath') != str(DOCKER_BOOT_GUARD_FRAGMENT) or
            properties.get('DropInPaths', '').split() != [str(DOCKER_BOOT_GUARD_DROPIN)] or
            systemd_exec_paths(properties.get('ExecStart', '')) !=
            [DOCKER_BOOT_GUARD_EXECSTART[0]] or
            systemd_exec_argvs(properties.get('ExecStart', '')) !=
            [DOCKER_BOOT_GUARD_EXECSTART] or
            systemd_exec_paths(properties.get('ExecStartPre', '')) !=
            [expected_argv[0]] or
            systemd_exec_argvs(properties.get('ExecStartPre', '')) != [expected_argv]):
        return False
    ignored = {'FragmentPath', 'DropInPaths', 'ExecStartPre'}
    if any(host_unit_references_application(value)
           for key, value in properties.items() if key not in ignored):
        return False
    try:
        protected(DOCKER_BOOT_GUARD_FRAGMENT)
        for path in (DOCKER_BOOT_GUARD_DROPIN, DOCKER_BOOT_GUARD_RUNTIME,
                     DOCKER_BOOT_GUARD_DIGEST, DOCKER_BOOT_GUARD_CONFIG):
            protected(path)
            require(stat.S_IMODE(path.stat().st_mode) == 0o600,
                    'Docker publisher guard files must be mode 0600')
        runtime = DOCKER_BOOT_GUARD_RUNTIME.read_bytes()
        digest = DOCKER_BOOT_GUARD_DIGEST.read_text().strip()
        require(len(runtime) <= 1024 * 1024 and
                digest == DOCKER_BOOT_GUARD_SHA256 and
                hashlib.sha256(runtime).hexdigest() == DOCKER_BOOT_GUARD_SHA256 and
                DOCKER_BOOT_GUARD_DROPIN.read_bytes() == expected_docker_boot_guard_dropin(),
                'Docker publisher guard differs from the reviewed firewall-only helper')
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    return True

def save_runtime_state(state):
    require(STATE_FILE is not None, 'runtime state path not initialized')
    temporary = STATE_FILE.with_suffix('.pending')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'w') as target:
            json.dump(state, target, sort_keys=True)
            target.flush()
            os.fsync(target.fileno())
        os.replace(temporary, STATE_FILE)
        sync_directory(STATE_FILE.parent)
    finally:
        temporary.unlink(missing_ok=True)

def write_private_file_once(path, content):
    protected(path.parent, directory=True)
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as target:
            target.write(content)
            target.flush()
            os.fsync(target.fileno())
        sync_directory(path.parent)
    except BaseException:
        path.unlink(missing_ok=True)
        raise

def replace_pending_activation_marker(record):
    protected(ROOT, directory=True)
    protected(PENDING_MARKER)
    temporary = ROOT / ('.activation-pending-' + str(os.getpid()) + '-' +
                        str(time.time_ns()) + '.tmp')
    content = json.dumps(record, sort_keys=True).encode()
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'wb') as target:
            target.write(content)
            target.flush()
            os.fsync(target.fileno())
        os.replace(temporary, PENDING_MARKER)
        sync_directory(ROOT)
    finally:
        temporary.unlink(missing_ok=True)

def create_pending_activation_marker(plan, result, resume=False):
    protected(ROOT, directory=True)
    if resume:
        marker = read_protected(PENDING_MARKER)
        require(marker.get('status') == 'activation_in_progress' and
                marker.get('plan_sha256') == result['plan_sha256'] and
                marker.get('candidate_sha') == plan['approved_candidate_sha'] and
                marker.get('pre_change_sha') == plan['pre_change_sha'] and
                marker.get('target_schema') == plan['target_schema'],
                'resume marker identity mismatch')
        return
    require(not PENDING_MARKER.exists() and not PENDING_MARKER.is_symlink(),
            'an earlier controlled activation still needs operator review')
    record = {
        'status': 'activation_in_progress',
        'plan_sha256': result['plan_sha256'],
        'candidate_sha': plan['approved_candidate_sha'],
        'pre_change_sha': plan['pre_change_sha'],
        'target_schema': plan['target_schema'],
        'started_at': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
    }
    descriptor = os.open(PENDING_MARKER, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'w') as target:
            json.dump(record, target, sort_keys=True)
            target.flush()
            os.fsync(target.fileno())
        sync_directory(ROOT)
    finally:
        if PENDING_MARKER.exists():
            require(stat.S_IMODE(PENDING_MARKER.stat().st_mode) == 0o600,
                    'activation marker mode is not protected')

def preserve_resume_unit_backups(prior_stage, stage, previous_state):
    """Verify and carry owned host-unit definitions before rebinding a plan."""
    records = previous_state.get('unit_masks', {})
    require(type(records) is dict, 'invalid saved host unit mask records')
    allowed = {'alphatrade-' + job + suffix for job in HOST_JOBS
               for suffix in ('.service', '.timer')}
    local_backups = {}
    for name, record in records.items():
        require(name in allowed and type(record) is dict and
                record.get('kind') in {'local', 'runtime'},
                'invalid saved host unit mask record')
        if record['kind'] != 'local':
            continue
        checksum = record.get('sha256')
        require(type(checksum) is str and re.fullmatch(r'[0-9a-f]{64}', checksum) is not None,
                'invalid saved host unit backup checksum')
        directory = protected(prior_stage / 'host-unit-definitions', directory=True)
        require(stat.S_IMODE(directory.stat().st_mode) == 0o700,
                'host unit backup directory must be mode 0700')
        source = protected(directory / (name + '.unit'))
        require(stat.S_IMODE(source.stat().st_mode) == 0o600,
                'host unit backup must be private mode 0600')
        contents = source.read_bytes()
        require(hashlib.sha256(contents).hexdigest() == checksum,
                'host unit backup checksum mismatch')
        local_backups[name] = contents
    if not local_backups:
        return

    destination = stage / 'host-unit-definitions'
    if destination.exists() or destination.is_symlink():
        protected(destination, directory=True)
        require(stat.S_IMODE(destination.stat().st_mode) == 0o700,
                'host unit backup directory must be mode 0700')
        for name, contents in local_backups.items():
            target = destination / (name + '.unit')
            if target.exists() or target.is_symlink():
                protected(target)
                require(stat.S_IMODE(target.stat().st_mode) == 0o600 and
                        target.read_bytes() == contents,
                        'staged host unit backup differs from original')
    else:
        destination.mkdir(mode=0o700)
        protected(destination, directory=True)
        sync_directory(stage)
    for name, contents in local_backups.items():
        target = destination / (name + '.unit')
        if not target.exists() and not target.is_symlink():
            write_private_file_once(target, contents)

def verify_074_resume_origin(plan, result, stage, marker):
    """Check the original protected 069 records before a future 074 resume."""
    require(plan.get('version') == 4 and type(plan.get('resume_from')) is dict,
            '074 resume origin is missing')
    origin = plan['resume_from']
    require(re.fullmatch('[0-9a-f]{64}', origin.get('plan_sha256', '')) is not None and
            re.fullmatch('[0-9a-f]{40}', origin.get('candidate_sha', '')) is not None,
            'invalid original activation identity')
    prior_stage = protected(ROOT / ('prepared-' + origin['plan_sha256']), directory=True)
    original_marker = (PENDING_MARKER if marker.get('target_schema') == '069_staff_low_stock_alerts'
                       else stage / 'superseded-activation-pending.json')
    if original_marker != PENDING_MARKER:
        require(marker.get('target_schema') == plan['target_schema'] and
                marker.get('plan_sha256') == result['plan_sha256'] and
                marker.get('candidate_sha') == plan['approved_candidate_sha'] and
                marker.get('resumed_from') == {
                    'plan_sha256': origin['plan_sha256'], 'candidate_sha': origin['candidate_sha']},
                '074 retry does not match the original continuation')
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    require(spec is not None and spec.loader is not None, 'recovery validator unavailable')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    def original_bytes(path):
        path = protected(path)
        require(0 < path.stat().st_size <= module.MAX_BYTES, 'invalid original record size')
        return path.read_bytes()
    reviewed = module.inspect_074_resume_origin(
        plan, marker=original_bytes(original_marker),
        prepared=original_bytes(prior_stage / 'prepared.json'),
        runtime_state=original_bytes(prior_stage / 'runtime-state.json'))
    require(reviewed.get('plan_sha256') == result['plan_sha256'] and
            reviewed.get('activation_authorized') is False,
            'original 069 records are not bound to this plan')
    repository = protected(ROOT / 'source.git', directory=True)
    old_candidate, new_candidate = origin['candidate_sha'], plan['approved_candidate_sha']
    require(run('git', '--git-dir=' + str(repository), 'rev-parse', old_candidate + '^{commit}') == old_candidate and
            run('git', '--git-dir=' + str(repository), 'merge-base', old_candidate, new_candidate) == old_candidate,
            '074 candidate must descend from the original activation')
    changed = run('git', '--git-dir=' + str(repository), 'diff', '--no-renames', '--name-only',
                  old_candidate, new_candidate, '--', 'backend/app/migrations/versions').splitlines()
    require(all(re.fullmatch(r'backend/app/migrations/versions/0(?:70|71|72|73|74)_[A-Za-z0-9_]+\.py', path)
                for path in changed), 'earlier migration source changed since the original activation')

def prepare_activation_resume(plan, result, stage):
    """Resume only a fenced, still-pre-schema activation after exact validation."""
    global STATE_FILE
    marker = read_protected(PENDING_MARKER)
    target_matches = marker.get('target_schema') == plan['target_schema']
    if plan.get('version') == 4:
        require(marker.get('target_schema') in {'069_staff_low_stock_alerts', plan['target_schema']},
                '074 continuation has an unexpected original schema')
        verify_074_resume_origin(plan, result, stage, marker)
        target_matches = True
    require(marker.get('status') == 'activation_in_progress' and
            marker.get('pre_change_sha') == plan['pre_change_sha'] == PRE and
            target_matches and
            re.fullmatch(r'[0-9a-f]{64}', marker.get('plan_sha256', '')) is not None and
            re.fullmatch(r'[0-9a-f]{40}', marker.get('candidate_sha', '')) is not None,
            'pending activation is not resumable by this release plan')
    same_attempt = (marker['plan_sha256'] == result['plan_sha256'] and
                    marker['candidate_sha'] == plan['approved_candidate_sha'])
    if same_attempt:
        prior_stage = stage
    else:
        prior_stage = ROOT / ('prepared-' + marker['plan_sha256'])
        protected(prior_stage, directory=True)
        prior_prepared = read_protected(prior_stage / 'prepared.json')
        prior_sources = prior_prepared.get('sources')
        require(prior_prepared.get('plan_sha256') == marker['plan_sha256'] and
                prior_prepared.get('target_schema') == marker['target_schema'] and
                isinstance(prior_sources, dict) and
                isinstance(prior_sources.get('candidate'), dict) and
                prior_sources['candidate'].get('sha') == marker['candidate_sha'],
                'pending activation does not match its prepared source')
        repository = protected(ROOT / 'source.git', directory=True)
        old_candidate = marker['candidate_sha']
        new_candidate = plan['approved_candidate_sha']
        require(run('git', '--git-dir=' + str(repository), 'rev-parse',
                    old_candidate + '^{commit}') == old_candidate and
                run('git', '--git-dir=' + str(repository), 'merge-base',
                    old_candidate, new_candidate) == old_candidate,
                'resume candidate must descend from the fenced activation')
    previous_state_path = prior_stage / 'runtime-state.json'
    previous_state = read_protected(previous_state_path)
    require(isinstance(previous_state.get('db'), str) and
            isinstance(previous_state.get('listener'), dict) and
            isinstance(previous_state.get('containers'), list) and
            previous_state['containers'],
            'original activation snapshot is incomplete')

    deployed = protected(APP / '.deployed-commit')
    require(deployed.read_text().strip() == plan['pre_change_sha'],
            'deployed release changed after the failed activation')
    rows = inventory()
    current = {row['Id']: row for row in rows}
    prior_services = {row.get('id'): row.get('service')
                      for row in previous_state['containers']}
    require(None not in prior_services and len(prior_services) == len(previous_state['containers']) and
            {identifier: row['Config']['Labels']['com.docker.compose.service']
             for identifier, row in current.items()} == prior_services,
            'container inventory differs from the original activation snapshot')
    db = next((row for row in rows
               if row['Config']['Labels']['com.docker.compose.service'] == 'db'), None)
    require(db is not None and db['Id'] == previous_state['db'] and
            db.get('State', {}).get('Running') is True,
            'resume requires the original running database container')
    schema = sql(db['Id'], 'SELECT version_num FROM alembic_version')
    listener = sql(db['Id'], 'SHOW listen_addresses')
    require(schema == plan['pre_schema'],
            'resume requires the original reviewed pre-change schema')
    applications_stopped = all(
        not row.get('State', {}).get('Running', False)
        for row in rows if row['Id'] != db['Id'])
    if applications_stopped and listener == 'localhost':
        # The ordinary continuation starts from an already-established fence.
        verify_503()
        collect_fence()
    else:
        # A previous attempt may have been brought back to the exact old
        # deployment. Accept that state only when every saved container,
        # restart policy and the complete PostgreSQL listener configuration
        # still match the pre-fence snapshot. The caller holds both locks; the
        # following fence() then installs 503 before stopping any writer.
        saved = {row['id']: row for row in previous_state['containers']}
        restored_snapshot = (
            set(saved) == set(current) and
            all(type(saved[identifier].get('running')) is bool and
                saved[identifier]['running'] == row.get('State', {}).get('Running', False) and
                isinstance(saved[identifier].get('restart_policy'), dict) and
                saved[identifier]['restart_policy'] ==
                row['HostConfig'].get('RestartPolicy', {'Name': 'no'})
                for identifier, row in current.items())
        )
        observed_listener = listener_configuration(db['Id'])
        observed_listener['published_ports'] = db['HostConfig'].get('PortBindings', {})
        require(restored_snapshot and observed_listener == previous_state['listener'],
                'resume requires either the existing fence or the exact restored pre-fence snapshot')

    protected(stage, directory=True)
    state_path = stage / 'runtime-state.json'
    state_exists = state_path.exists() or state_path.is_symlink()
    if state_exists:
        current_state = read_protected(state_path)
        require((same_attempt and all(current_state.get(key) == previous_state.get(key)
                                     for key in ('db', 'listener', 'containers'))) or
                (not same_attempt and current_state == previous_state),
                'resumed runtime snapshot conflicts with the original activation')
    # Host-unit mask records refer to plan-local backup files. Keep those files
    # with the copied snapshot, including on a retry after an interrupted copy.
    preserve_resume_unit_backups(prior_stage, stage, previous_state)
    if not state_exists and previous_state_path != state_path:
        write_private_file_once(
            state_path, (json.dumps(previous_state, sort_keys=True) + '\n').encode())
    elif not state_exists:
        require(state_path.is_file(), 'resume runtime snapshot is unavailable')

    if not same_attempt:
        marker_archive = stage / 'superseded-activation-pending.json'
        old_bytes = PENDING_MARKER.read_bytes()
        if marker_archive.exists() or marker_archive.is_symlink():
            require(protected(marker_archive).read_bytes() == old_bytes,
                    'superseded activation marker archive changed')
        else:
            write_private_file_once(marker_archive, old_bytes)
        replace_pending_activation_marker({
            'status': 'activation_in_progress',
            'plan_sha256': result['plan_sha256'],
            'candidate_sha': plan['approved_candidate_sha'],
            'pre_change_sha': plan['pre_change_sha'],
            'target_schema': plan['target_schema'],
            'started_at': marker.get('started_at'),
            'resumed_at': datetime.now(timezone.utc).isoformat().replace('+00:00', 'Z'),
            'resumed_from': {
                'plan_sha256': marker['plan_sha256'],
                'candidate_sha': marker['candidate_sha'],
            },
        })
    STATE_FILE = state_path
    return state_path

def clear_pending_activation_marker(plan, result):
    protected(PENDING_MARKER)
    marker = read_protected(PENDING_MARKER)
    require(marker.get('plan_sha256') == result['plan_sha256'] and
            marker.get('candidate_sha') == plan['approved_candidate_sha'] and
            marker.get('target_schema') == plan['target_schema'] and
            marker.get('status') == 'activation_in_progress',
            'activation marker identity mismatch')
    PENDING_MARKER.unlink()
    sync_directory(ROOT)

def wait_inactive(unit):
    for attempt in range(181):
        state = run('systemctl', 'show', unit, '--property=ActiveState', '--value')
        if state in {'inactive', 'failed'}:
            return
        require(attempt < 180, 'host cycle did not finish; no forced interruption')
        time.sleep(5)

def verify_mirror_disabled():
    config = Path('/etc/ckc-neon-mirror.env')
    if not config.exists() and not config.is_symlink():
        return
    protected(config)
    helper = protected(Path('/etc/ckc-neon-mirror/mirror-runtime.py'))
    # Reuse the installed read-only target query and private-password handling.
    # No subscription or replication-slot mutation occurs here.
    code = ('import runpy,json; m=runpy.run_path(' + repr(str(helper)) + '); '
            'c=m["Config"].from_environment(); d=m["Postgres"](c); d.load_password(); '
            's=m["Runner"](c,d).subscription(); '
            'assert s is not None and s["enabled"] is False and s["workers"] == 0; '
            'print("disabled")')
    require(run('/bin/bash', '-c', 'set -a; source /etc/ckc-neon-mirror.env; '
                'exec /usr/bin/python3 -I -c "$1"', 'mirror-observation', code) == 'disabled',
            'Neon subscription must be disabled with no target workers')

def hold_mirror_lock():
    if MIRROR_LOCKS:
        return
    path = Path('/run/lock/alphatrade-neon-mirror.lock')
    fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    holder = os.fdopen(fd, 'a')
    try:
        protected(path)
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BaseException:
        holder.close()
        raise
    MIRROR_LOCKS.append(holder)

def validate_release_verification(record, plan, now=None):
    require(record.get('head_sha') == plan['approved_candidate_sha'] and
            record.get('status') == 'completed' and record.get('conclusion') == 'success',
            'exact candidate successful verification required')
    if record.get('kind') != 'local_exact_candidate':
        require(record.get('path') == '.github/workflows/release-gate.yml' and
                type(record.get('id')) is int and record['id'] > 0,
                'exact candidate green GitHub Release Gate evidence required')
        return
    require(set(record) == {'kind', 'head_sha', 'status', 'conclusion', 'worktree_clean',
                            'source_archive_sha256', 'completed_at', 'checks'},
            'local verification fields mismatch')
    require(record['worktree_clean'] is True and
            re.fullmatch('[0-9a-f]{64}', record['source_archive_sha256']) is not None,
            'local verification must bind a clean immutable source archive')
    now = now or datetime.now(timezone.utc)
    try:
        completed = datetime.fromisoformat(record['completed_at'].replace('Z', '+00:00'))
        require(completed.utcoffset() is not None and
                0 <= (now - completed).total_seconds() <= 86400,
                'local verification must be fresh')
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError('invalid local verification completion time') from exc
    checks = record['checks']
    require(type(checks) is dict and set(checks) == {'check:phase', 'test:ci'},
            'complete phase and CI-equivalent local checks required')
    for name, check in checks.items():
        require(type(check) is dict and set(check) == {'command', 'exit_code', 'log_sha256'} and
                check['command'] == ['corepack', 'pnpm', 'run', name] and
                type(check['exit_code']) is int and check['exit_code'] == 0 and
                type(check['log_sha256']) is str and
                re.fullmatch('[0-9a-f]{64}', check['log_sha256']) is not None,
                'local verification check failed or has incomplete provenance')
        path = protected(ROOT / 'input/verification-logs' / (check['log_sha256'] + '.log'))
        require(stat.S_IMODE(path.stat().st_mode) == 0o600 and
                0 < path.stat().st_size <= 64 * 1024 * 1024,
                'invalid local verification log')
        with path.open('rb') as stream:
            checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
        require(checksum == check['log_sha256'], 'local verification log changed')


def activation_gate(plan, result):
    global NGINX
    require(plan.get('version') != 4 or result.get('evidence_status') == 'validated_isolated_outputs',
            'schema-074 requires complete validated isolated evidence before activation')
    require(plan.get('recovery_mode') == 'forward_only_no_database_restore',
            'only the explicitly approved forward-only recovery mode is supported')
    # Existing authenticated root custody establishes provenance. Hashes prevent
    # artifact/code mixups; neither JSON assertions nor signatures prove a run.
    protected(ROOT / 'input/receipt.json')
    ci = read_protected(ROOT / 'input/release-gate.json')
    validate_release_verification(ci, plan)
    review = read_protected(ROOT / 'input/activation-review.json')
    expected_review = {
        'action': result['review_action'],
        'plan_sha256': result['plan_sha256'],
        'receipt_sha256': result['receipt_sha256'],
        'release_gate_sha256': canonical(ci),
        'project': 'ckc',
    }
    expected_review.update({
        'recovery_mode': 'forward_only_no_database_restore',
        'data_recovery_acknowledgment':
            'FORWARD_ONLY_NO_DATABASE_RESTORE_RECOVERY_POINT_RETAINED_RESTORE_UNTESTED',
    })
    code_hashes = review.get('runner_code_sha256')
    require(type(code_hashes) is dict and 1 <= len(code_hashes) <= 16,
            'captured runner code provenance required')
    for name, checksum in code_hashes.items():
        require(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]{0,95}', name) is not None and
                type(checksum) is str and re.fullmatch('[0-9a-f]{64}', checksum) is not None,
                'invalid runner code identity')
        code = protected(ROOT / 'input/runner' / name)
        require(stat.S_IMODE(code.stat().st_mode) == 0o600, 'runner provenance must be mode 0600')
        require(hashlib.sha256(code.read_bytes()).hexdigest() == checksum,
                'captured runner code changed')
    expected_review['runner_code_sha256'] = code_hashes
    require(review == expected_review, 'missing exact root operator recovery-mode review')
    stage = ROOT / ('prepared-' + result['plan_sha256'])
    prepared = read_protected(stage / 'prepared.json')
    require(prepared['plan_sha256'] == result['plan_sha256'], 'preparation plan mismatch')
    if ci.get('kind') == 'local_exact_candidate':
        require(ci['source_archive_sha256'] == prepared['sources']['candidate']['archive_sha256'],
                'local verification source archive differs from prepared candidate')
    assert_post_schema_fallback_boundary(plan, result)
    require(set(prepared['sources']) == {'candidate', 'pre_change', 'post_schema_fallback'},
            'prepared source roles are incomplete or unexpected')
    expected_shas = {
        'candidate': plan['approved_candidate_sha'],
        'pre_change': plan['pre_change_sha'],
        'post_schema_fallback': plan['post_schema_fallback_sha'],
    }
    for role, record in prepared['sources'].items():
        require(role in expected_shas and record['sha'] == expected_shas[role],
                'prepared source SHA mismatch')
        sha = expected_shas[role]
        archive_path = protected(stage / role / (sha + '.tar'))
        require(hashlib.sha256(archive_path.read_bytes()).hexdigest() == record['archive_sha256'],
                'prepared archive changed')
        source = stage / role / sha
        with tarfile.open(archive_path) as stream:
            for member in stream.getmembers():
                path = protected(source / member.name, directory=member.isdir())
                if member.isfile():
                    require(path.read_bytes() == stream.extractfile(member).read(),
                            'prepared source changed')
        for service, image in record['images'].items():
            require(run('docker', 'image', 'inspect', '--format', '{{.Id}}', image) == image,
                    'prepared image unavailable')
        if plan['version'] >= 2:
            require(set(record['images']) == set(plan['source_images'][role]),
                    'prepared source contains an unbound image')
        for service, image in plan['source_images'][role].items():
            require(record['images'].get(service) == image, 'rehearsal image mismatch')
    if plan['version'] >= 2:
        verify_runner_provenance(
            plan['version'],
            code_hashes,
            stage / 'candidate' / plan['approved_candidate_sha'],
        )
    require(set(prepared['sources']) == {'candidate', 'pre_change', 'post_schema_fallback'},
            'missing prepared sources')
    # Do this before maintenance, writer fencing, or any migration. Repeat it
    # at the migration boundary in case this function is ever bypassed.
    verify_candidate_migration_image(plan, prepared)
    protected(COLLECTOR)
    NGINX = maintenance_image(stage / 'candidate' / plan['approved_candidate_sha'])
    # No pull is attempted after ingress or writer mutation.
    run('docker', 'image', 'inspect', '--format', '{{.Id}}', NGINX)
    return stage, prepared

def verify_runner_provenance(plan_version, code_hashes, candidate_source):
    suffix = {2: '068', 3: '069', 4: '074'}.get(plan_version)
    require(suffix is not None, 'unsupported recovery runner profile')
    expected_paths = {
        'recovery-controlled-release.sh': candidate_source / 'scripts/recovery-controlled-release.sh',
        'recovery-forward-probe-058-to-' + suffix + '.py': candidate_source / ('scripts/recovery-forward-probe-058-to-' + suffix + '.py'),
        'recovery-forward-runtime-058-to-' + suffix + '.py': candidate_source / ('scripts/recovery-forward-runtime-058-to-' + suffix + '.py'),
        'recovery_release_plan.py': candidate_source / 'scripts/recovery_release_plan.py',
        'recovery_writer_fence.py': candidate_source / 'scripts/recovery_writer_fence.py',
    }
    if plan_version == 4:
        for name in ('recovery-forward-runtime-058-to-069.py',
                     'recovery-forward-probe-058-to-069.py',
                     'recovery_preservation_070_to_073.py', 'check_migration_safety.py'):
            expected_paths[name] = candidate_source / 'scripts' / name
    require(set(code_hashes) == set(expected_paths),
            'schema-' + suffix + ' review must bind the exact rehearsal and operator code set')
    installed = {
        'recovery-controlled-release.sh': OPERATOR,
        'recovery_release_plan.py': TOOL,
        'recovery_writer_fence.py': COLLECTOR,
    }
    for name, source_file in expected_paths.items():
        reviewed_hash = code_hashes[name]
        source_file = protected(source_file)
        runner_file = protected(ROOT / 'input/runner' / name)
        require(hashlib.sha256(source_file.read_bytes()).hexdigest() == reviewed_hash and
                hashlib.sha256(runner_file.read_bytes()).hexdigest() == reviewed_hash,
                'reviewed runner code is not from the exact candidate')
        if name in installed:
            installed_file = protected(installed[name])
            require(hashlib.sha256(installed_file.read_bytes()).hexdigest() == reviewed_hash,
                    'installed recovery tool differs from reviewed candidate')

def verify_v2_runner_provenance(code_hashes, candidate_source):
    verify_runner_provenance(2, code_hashes, candidate_source)

def assert_post_schema_fallback_boundary(plan, result):
    allowed = set(result.get('compatible_source_diff_allowlist', []))
    if not allowed:
        return
    repository = protected(ROOT / 'source.git', directory=True)
    fallback = plan['post_schema_fallback_sha']
    candidate = plan['approved_candidate_sha']
    require(fallback != candidate, 'post-schema fallback must be a distinct source commit')
    require(run('git', '--git-dir=' + str(repository), 'merge-base', fallback, candidate) == fallback,
            'post-schema fallback must be an ancestor of the candidate')
    changed = set(run('git', '--git-dir=' + str(repository), 'diff', '--no-renames', '--name-only',
                      fallback, candidate).splitlines())
    require(changed <= allowed,
            'candidate changes application runtime beyond the schema-' +
            plan['target_schema'].split('_', 1)[0] + ' fallback')

def maintenance_image(source):
    dockerfile = protected(source / 'nginx/Dockerfile')
    matches = re.findall(r'^ARG NGINX_BASE_IMAGE=(nginx:[^\s]+@sha256:[0-9a-f]{64})$',
                         dockerfile.read_text(), re.MULTILINE)
    require(len(matches) == 1, 'candidate must supply one repository-pinned nginx base')
    return matches[0]

def inventory():
    identifiers = run('docker', 'ps', '-aq', '--filter', 'label=com.docker.compose.project=' + PROJECT).split()
    require(identifiers, 'empty ckc inventory')
    rows = json.loads(run('docker', 'inspect', *identifiers))
    known = {'db', 'rustfs', 'nginx', 'app', 'auth-service', 'worker', 'worker-media',
             'worker-maintenance', 'health-monitor', 'vector', 'grafana', 'loki',
             'loki-init', 'migrate', 'auth-migrate', 'rustfs-init', 'seed', 'seed-auth', 'certbot'}
    for row in rows:
        labels = row['Config']['Labels']
        require(labels.get('com.docker.compose.project') == PROJECT and
                labels.get('com.docker.compose.service') in known, 'unknown ckc container')
    require(sum(row['Config']['Labels']['com.docker.compose.service'] == 'db' for row in rows) == 1,
            'expected exactly one ckc DB')
    return rows

def sql(db, statement):
    return run('docker', 'exec', db, 'psql', '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1',
               '-U', 'alphatrade', '-d', 'alphatrade', '-c', statement)

def collect_fence(allow_owned_clients=False):
    # Observe directly so structural faults can be separated from the temporary
    # client-drain state. The final check still requires exactly zero clients.
    report = json.loads(run('python3', '-I', '-c',
        'import importlib.util,json,sys; '
        's=importlib.util.spec_from_file_location("fence",sys.argv[1]); '
        'm=importlib.util.module_from_spec(s); s.loader.exec_module(m); '
        'print(json.dumps(m.observe(sys.argv[2])))', str(COLLECTOR), PROJECT))
    faults = set(report.get('faults', []))
    permitted = {'FOREIGN_DATABASE_CLIENTS'} if allow_owned_clients else set()
    require(report.get('project') == PROJECT and not faults - permitted and
            type(report.get('foreign_database_clients')) is int and
            report['foreign_database_clients'] >= 0 and
            (allow_owned_clients or report['foreign_database_clients'] == 0),
            'exclusive writer fence not proven')
    return report

# Bound the sorted aggregate so this read cannot grow without limit. The
# products primary key supplies the order; no product data is written to the
# operator output or its evidence files.
PRODUCT_IDENTITY_LIMIT = 100000
PRODUCT_IDENTITY_SQL = """WITH ids AS MATERIALIZED (
    SELECT id FROM public.products ORDER BY id LIMIT 100001
)
SELECT pg_catalog.json_build_object(
    'count', pg_catalog.count(*),
    'sha256', pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(
        COALESCE(pg_catalog.string_agg(id::text, ',' ORDER BY id), ''),
        'UTF8')), 'hex'))
FROM ids"""

def observe_product_identity(stage, plan, result, db, phase):
    """Record bounded ID-set evidence under an already established fence."""
    require(plan.get('version') == 4, 'product identity requires the 074 plan')
    require(phase in {'before', 'after-alembic', 'after-auth'}, 'invalid product observation phase')
    require(STATE_FILE is not None and STATE_FILE.parent == stage and
            re.fullmatch('[0-9a-f]{64}', db) is not None and runtime_state().get('db') == db,
            'product observation database identity mismatch')
    require(re.fullmatch('[0-9a-f]{64}', result.get('plan_sha256', '')) is not None and
            canonical(plan) == result['plan_sha256'], 'product observation plan mismatch')
    expected_schema = plan['pre_schema'] if phase == 'before' else plan['target_schema']
    verify_503()
    collect_fence()
    require(sql(db, 'SHOW listen_addresses') == 'localhost' and
            sql(db, 'SELECT version_num FROM alembic_version') == expected_schema,
            'product observation requires the fenced database and expected schema')
    observed = json.loads(sql(db, PRODUCT_IDENTITY_SQL))
    require(type(observed) is dict and set(observed) == {'count', 'sha256'} and
            type(observed['count']) is int and 0 <= observed['count'] <= PRODUCT_IDENTITY_LIMIT and
            type(observed['sha256']) is str and
            re.fullmatch('[0-9a-f]{64}', observed['sha256']) is not None,
            'invalid or over-limit product identity observation')
    require(sql(db, 'SHOW listen_addresses') == 'localhost' and
            sql(db, 'SELECT version_num FROM alembic_version') == expected_schema,
            'product observation database fence or schema changed')
    collect_fence()
    verify_503()
    record = {'plan_sha256': result['plan_sha256'], 'database_container': db,
              'schema': expected_schema, 'phase': phase, 'identity': observed}
    path = stage / ('product-identity-' + phase + '.json')
    content = (json.dumps(record, sort_keys=True, separators=(',', ':')) + '\n').encode()
    if path.exists() or path.is_symlink():
        require(read_protected(path) == record and stat.S_IMODE(path.stat().st_mode) == 0o600,
                'existing product identity evidence differs')
    else:
        write_private_file_once(path, content)
    return observed

def drain_owned_clients(db, rows):
    clients = json.loads(sql(db, "SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json) FROM "
        "(SELECT pid,usename,application_name,backend_type,client_addr::text AS client_addr "
        "FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() "
        "AND backend_type IN ('client backend','walsender')) s"))
    applications = {'app': {'alphatrade-api', 'alphatrade-backend'},
                    'auth-service': {'alphatrade-auth-service'},
                    'worker': {'alphatrade-worker-notification'},
                    'worker-media': {'alphatrade-worker-media'},
                    'worker-maintenance': {'alphatrade-worker-maintenance'},
                    'migrate': {'alphatrade-migrate'}}
    identities = {(address.get('IPAddress'), name)
                  for row in rows for address in row['NetworkSettings']['Networks'].values()
                  for name in applications.get(row['Config']['Labels']['com.docker.compose.service'], set())
                  if address.get('IPAddress')}
    for client in clients:
        require(client['backend_type'] == 'client backend' and client['usename'] == 'alphatrade'
                and (client['client_addr'], client['application_name']) in identities
                and type(client['pid']) is int and client['pid'] > 0,
                'unowned DB client/walsender; pause mirror or investigate without blind termination')
    for client in clients:
        require(sql(db, 'SELECT pg_terminate_backend(' + str(client['pid']) + ')') == 't',
                'owned DB client termination failed')

def unit_mask_paths(name):
    allowed = {'alphatrade-' + job + suffix for job in HOST_JOBS for suffix in ('.service', '.timer')}
    require(name in allowed, 'host unit is outside the exact AlphaTrade allowlist')
    require(STATE_FILE is not None, 'plan runtime state must be selected before masking')
    protected(STATE_FILE.parent, directory=True)
    protected(SYSTEM_UNIT_DIR, directory=True)
    protected(RUNTIME_UNIT_DIR, directory=True)
    return SYSTEM_UNIT_DIR / name, RUNTIME_UNIT_DIR / name

def owned_null_mask(path):
    info = path.lstat()
    require(stat.S_ISLNK(info.st_mode) and info.st_uid == 0 and os.readlink(path) == '/dev/null',
            'host unit mask is not the expected root-owned /dev/null symlink')

def original_unit_bytes(path, record):
    info = path.lstat()
    require(stat.S_ISREG(info.st_mode) and info.st_uid == record['uid'] and
            info.st_gid == record['gid'] and stat.S_IMODE(info.st_mode) == record['mode'],
            'host unit definition metadata changed')
    contents = path.read_bytes()
    require(hashlib.sha256(contents).hexdigest() == record['sha256'], 'host unit definition changed')
    return contents

def unit_backup(name, record):
    path = STATE_FILE.parent / 'host-unit-definitions' / (name + '.unit')
    protected(path)
    require(stat.S_IMODE(path.stat().st_mode) == 0o600, 'host unit backup must be private mode 0600')
    contents = path.read_bytes()
    require(hashlib.sha256(contents).hexdigest() == record['sha256'], 'host unit backup checksum mismatch')
    return contents

def mask_host_unit(name):
    local, runtime = unit_mask_paths(name)
    state = runtime_state()
    prior = state['host_units'][name]
    if prior['unit_file_state'] in {'masked', 'masked-runtime'}:
        require(run('systemctl', 'show', name, '--property=LoadState', '--value') == 'masked',
                'pre-existing host mask no longer effective')
        return
    records = state.setdefault('unit_masks', {})
    record = records.get(name)
    if record is None:
        require(not runtime.exists() and not runtime.is_symlink(), 'foreign runtime unit mask or definition')
        if local.exists() or local.is_symlink():
            protected(local)  # Reject aliases/foreign symlinks, including unowned masks.
            info = local.lstat()
            require(stat.S_ISREG(info.st_mode) and info.st_uid == 0, 'local host unit must be root-owned regular file')
            contents = local.read_bytes()
            directory = STATE_FILE.parent / 'host-unit-definitions'
            directory.mkdir(mode=0o700, exist_ok=True)
            protected(directory, directory=True)
            require(stat.S_IMODE(directory.stat().st_mode) == 0o700, 'host unit backup directory must be mode 0700')
            backup = directory / (name + '.unit')
            fd = os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, 'wb') as target:
                target.write(contents)
                target.flush()
                os.fsync(target.fileno())
            sync_directory(directory)
            record = {'kind': 'local', 'sha256': hashlib.sha256(contents).hexdigest(),
                      'mode': stat.S_IMODE(info.st_mode), 'uid': info.st_uid, 'gid': info.st_gid}
        else:
            record = {'kind': 'runtime'}
        record['phase'] = 'prepared'
        records[name] = record
        if name not in state.setdefault('introduced_masks', []):
            state['introduced_masks'].append(name)
    # Every attempt starts unverified, including a previously successful mask.
    # Backup bytes and recovery intent exist before replacing any unit.
    record['phase'] = 'prepared'
    save_runtime_state(state)
    if record['kind'] == 'local':
        unit_backup(name, record)
        require(not runtime.exists() and not runtime.is_symlink(), 'foreign runtime unit mask or definition')
        if local.is_symlink():
            owned_null_mask(local)
        else:
            original_unit_bytes(local, record)
            temporary = local.with_name('.' + name + '.mask-' + os.urandom(8).hex())
            os.symlink('/dev/null', temporary)
            try:
                original_unit_bytes(local, record)
                os.replace(temporary, local)
                sync_directory(SYSTEM_UNIT_DIR)
            finally:
                temporary.unlink(missing_ok=True)
        owned_null_mask(local)
        run('systemctl', 'daemon-reload')
    else:
        require(record['kind'] == 'runtime' and not local.exists() and not local.is_symlink(),
                'vendor unit gained a foreign local override')
        if runtime.exists() or runtime.is_symlink():
            owned_null_mask(runtime)
        else:
            run('systemctl', 'mask', '--runtime', name)
        owned_null_mask(runtime)
    require(run('systemctl', 'show', name, '--property=LoadState', '--value') == 'masked',
            'host unit mask did not take effect; writer fence not proven')
    state = runtime_state()
    state['unit_masks'][name]['phase'] = 'masked'
    save_runtime_state(state)

def unmask_host_unit(name):
    # Also callable by the parent after separately approving Neon alignment;
    # STATE_FILE must point to this exact plan's original runtime-state.json.
    local, runtime = unit_mask_paths(name)
    state = runtime_state()
    prior = state['host_units'][name]
    if prior['unit_file_state'] in {'masked', 'masked-runtime'}:
        return  # Never remove a mask that predates this operator.
    require(name in state.get('introduced_masks', []) and name in state.get('unit_masks', {}),
            'no owned host unit mask metadata')
    record = state['unit_masks'][name]
    if record['kind'] == 'local':
        contents = unit_backup(name, record)
        require(not runtime.exists() and not runtime.is_symlink(), 'foreign runtime unit mask or definition')
        if local.is_symlink():
            owned_null_mask(local)
            state['unit_masks'][name]['phase'] = 'restoring'
            save_runtime_state(state)
            temporary = local.with_name('.' + name + '.restore-' + os.urandom(8).hex())
            fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            try:
                with os.fdopen(fd, 'wb') as target:
                    target.write(contents)
                    target.flush()
                    os.fchown(target.fileno(), record['uid'], record['gid'])
                    os.fchmod(target.fileno(), record['mode'])
                    os.fsync(target.fileno())
                owned_null_mask(local)
                os.replace(temporary, local)
                sync_directory(SYSTEM_UNIT_DIR)
            finally:
                temporary.unlink(missing_ok=True)
        else:
            original_unit_bytes(local, record)  # Idempotent restore, no overwrite.
        original_unit_bytes(local, record)
        run('systemctl', 'daemon-reload')
    else:
        require(record['kind'] == 'runtime' and not local.exists() and not local.is_symlink(),
                'vendor unit gained a foreign local override')
        if runtime.exists() or runtime.is_symlink():
            owned_null_mask(runtime)
        else:
            require(record['phase'] in {'restoring', 'restored'}, 'owned runtime mask unexpectedly disappeared')
        state['unit_masks'][name]['phase'] = 'restoring'
        save_runtime_state(state)
    run('systemctl', 'unmask', '--runtime', name)
    require(run('systemctl', 'show', name, '--property=LoadState', '--value') == 'loaded' and
            run('systemctl', 'show', name, '--property=UnitFileState', '--value') == prior['unit_file_state'],
            'host unit definition/enabled state was not restored')
    state = runtime_state()
    state['unit_masks'][name]['phase'] = 'restored'
    save_runtime_state(state)

def fence_host_jobs(source):
    # Reject unknown AlphaTrade units instead of broad stopping host services.
    units = set(run('systemctl', 'list-unit-files', '--no-legend', '--no-pager').splitlines())
    names = {line.split()[0] for line in units if line.strip()}
    loaded = run('systemctl', 'list-units', '--all', '--plain', '--no-legend', '--no-pager')
    names.update(line.split()[0] for line in loaded.splitlines() if line.strip())
    concrete_names = {name for name in names if not uninstantiated_systemd_template(name)}
    allowed = {'alphatrade-' + name + suffix for name in HOST_JOBS for suffix in ('.service', '.timer')}
    for name in {name for name in concrete_names if name.startswith('alphatrade-')} - allowed:
        require(name in HISTORICAL_UNITS and
                run('systemctl', 'show', name, '--property=Transient', '--value') == 'yes' and
                run('systemctl', 'show', name, '--property=ActiveState', '--value') in {'inactive', 'failed'} and
                run('systemctl', 'show', name, '--property=Job', '--value') in {'', '0'} and
                run('systemctl', 'show', name, '--property=TriggeredBy', '--value') == '' and
                run('systemctl', 'show', name, '--property=Triggers', '--value') == '',
                'unreviewed or active AlphaTrade host unit')
    # A writer need not use our service-name prefix. Inspect command, environment,
    # and filesystem-access properties, not unit-file path names alone. Do not
    # stop unrelated host services; stop the release if a unit needs review.
    for name in sorted(concrete_names - allowed - HISTORICAL_UNITS):
        if not name.endswith(('.service', '.timer', '.path', '.socket')):
            continue
        properties = systemd_property_values(name)
        if name == 'docker.service':
            require(docker_boot_guard_is_safe(properties),
                    'unreviewed Docker host unit or publisher boot guard')
        else:
            require(not any(host_unit_references_application(value)
                            for value in properties.values()),
                    'unreviewed host unit may access AlphaTrade state')
    # Cron is never disabled globally or rewritten. An unaccounted host mutator
    # must be manually removed/fenced and independently reviewed first.
    for root in (Path('/etc/cron.d'), Path('/etc/cron.hourly'), Path('/etc/cron.daily'),
                 Path('/etc/cron.weekly'), Path('/etc/cron.monthly'),
                 Path('/var/spool/cron'), Path('/var/spool/cron/crontabs'), Path('/etc/crontab')):
        if root.exists():
            for path in ([root] if root.is_file() else root.rglob('*')):
                if path.is_file():
                    require(not any(token in path.read_text(errors='replace')
                                    for token in ('/opt/ckc', 'alphatrade', 'neon-mirror')),
                            'unfenced AlphaTrade cron mutator')
    selected = sorted(names & allowed, key=lambda name: (not name.endswith('.timer'), name))
    state = runtime_state()
    if 'host_units' not in state:
        state['host_units'] = {name: {
            'active': run('systemctl', 'show', name, '--property=ActiveState', '--value'),
            'unit_file_state': run('systemctl', 'show', name, '--property=UnitFileState', '--value'),
            'type': run('systemctl', 'show', name, '--property=Type', '--value') if name.endswith('.service') else 'timer',
        } for name in selected}
        save_runtime_state(state)
    require(set(selected) == set(state['host_units']), 'host unit inventory changed during fence')
    # Timers first; running oneshots must finish normally, particularly mirror
    # cycles whose finally path disables the target subscription.
    for name in selected:
        if name.endswith('.timer'):
            run('systemctl', 'stop', name)
    for name in selected:
        prior = state['host_units'][name]
        if prior['type'] == 'oneshot':
            wait_inactive(name)
        elif name.endswith('.service'):
            run('systemctl', 'stop', name)
        mask_host_unit(name)
        state = runtime_state()  # Keep helper metadata; never save a stale outer dict.
        wait_inactive(name)
    hold_mirror_lock()
    verify_mirror_disabled()
    return state['host_units']

def restore_host_jobs():
    state = runtime_state()
    for name, prior in state['host_units'].items():
        # Parent must separately align/reapprove Neon DDL before either timer
        # resumes. Keep their recorded prior states for that explicit step.
        if name.startswith(('alphatrade-neon-mirror.', 'alphatrade-neon-publisher-refresh.')):
            continue
        if name in state.get('introduced_masks', []):
            unmask_host_unit(name)
        if prior['active'] in {'active', 'activating', 'reloading'} and prior['type'] != 'oneshot':
            require(prior['unit_file_state'] not in {'masked', 'masked-runtime'},
                    'previously masked active unit requires manual review')
            run('systemctl', 'start', name)

def restart_database(db):
    run('docker', 'restart', db)
    for attempt in range(30):
        try:
            return sql(db, 'SHOW listen_addresses')
        except subprocess.SubprocessError:
            require(attempt < 29, 'database restart did not become ready')
            time.sleep(1)

def listener_configuration(db):
    source = sql(db, "SELECT source FROM pg_settings WHERE name='listen_addresses'")
    require(source != 'command line', 'command-line listener override cannot be fenced with ALTER SYSTEM')
    sourcefile = sql(db, "SELECT COALESCE(sourcefile,'') FROM pg_settings WHERE name='listen_addresses'")
    overrides = json.loads(sql(db, "SELECT COALESCE(json_agg(setting), '[]'::json) "
        "FROM pg_file_settings WHERE name='listen_addresses' AND error IS NULL "
        "AND sourcefile=current_setting('data_directory') || '/postgresql.auto.conf'"))
    require(len(overrides) <= 1, 'ambiguous prior automatic listener override')
    automatic = sourcefile.endswith('/postgresql.auto.conf')
    require(not automatic or len(overrides) == 1, 'effective automatic listener setting unavailable')
    return {'effective': sql(db, 'SHOW listen_addresses'), 'source': source,
            'sourcefile': sourcefile, 'auto_override': overrides[0] if automatic else None}

def preflight_listener():
    db = next(row for row in inventory() if row['Config']['Labels']['com.docker.compose.service'] == 'db')
    listener_configuration(db['Id'])

def restrict_listener(db):
    sql(db, "ALTER SYSTEM SET listen_addresses TO 'localhost'")
    if restart_database(db) != 'localhost':
        run('docker', 'stop', '--time', '30', db)
        raise ValueError('localhost listener not effective; database left stopped')
    collect_fence()

def restore_listener(db):
    state = runtime_state()
    collect_fence()
    prior = state['listener']
    if prior['auto_override'] is None:
        sql(db, 'ALTER SYSTEM RESET listen_addresses')
    else:
        literal = "'" + prior['auto_override'].replace("'", "''") + "'"
        sql(db, 'ALTER SYSTEM SET listen_addresses TO ' + literal)
    require(restart_database(db) == prior['effective'], 'prior DB listener was not restored')
    require(sql(db, "SELECT source FROM pg_settings WHERE name='listen_addresses'") == prior['source'] and
            sql(db, "SELECT COALESCE(sourcefile,'') FROM pg_settings WHERE name='listen_addresses'") == prior['sourcefile'],
            'prior DB listener configuration layer was not restored')
    collect_fence()
    verify_mirror_disabled()

def verify_503():
    for attempt in range(20):
        try:
            for path in ('/', '/api/auth/get-session', '/api/v1/health/ready'):
                status = run('curl', '--max-time', '2', '--silent', '--output', '/dev/null',
                             '--write-out', '%{http_code}', INGRESS + path)
                require(status == '503', 'maintenance 503 not observed')
            return
        except (ValueError, subprocess.SubprocessError):
            if attempt == 19:
                raise
            time.sleep(1)

def fence(plan, stage, result, resume=False):
    global STATE_FILE
    STATE_FILE = stage / 'runtime-state.json'
    rows = inventory()
    db = next(row for row in rows if row['Config']['Labels']['com.docker.compose.service'] == 'db')
    listener = listener_configuration(db['Id'])
    require(sql(db['Id'], 'SELECT version_num FROM alembic_version') == plan['pre_schema'],
            'database no longer at reviewed pre-schema')
    ids = {row['Id'] for row in rows}
    networks = {network for row in rows for network in row['NetworkSettings']['Networks']}
    for network in networks:
        peers = json.loads(run('docker', 'network', 'inspect', '--format', '{{json .Containers}}', network))
        require(not set(peers or {}) - ids, 'foreign network peer; explicit separate fencing required')
    # Storage ownership is independent of network membership. Reject other
    # containers sharing either database or object-store backing paths.
    stores = {mount['Source'] for row in rows
              if row['Config']['Labels']['com.docker.compose.service'] in {'db', 'rustfs'}
              for mount in row.get('Mounts', []) if mount.get('RW') and mount.get('Source')}
    all_ids = run('docker', 'ps', '-q').split()
    for row in (json.loads(run('docker', 'inspect', *all_ids)) if all_ids else []):
        if row['Id'] not in ids:
            for mount in row.get('Mounts', []):
                if not mount.get('Source'):
                    continue
                other = Path(mount['Source'])
                require(not any(other == Path(store) or other in Path(store).parents or
                                Path(store) in other.parents for store in stores),
                        'foreign storage mutator; no action taken against foreign project')
    state = runtime_state()
    if not state:
        listener['published_ports'] = db['HostConfig'].get('PortBindings', {})
        state = {'db': db['Id'], 'listener': listener, 'containers': [{'id': row['Id'],
                            'service': row['Config']['Labels']['com.docker.compose.service'],
                            'running': row.get('State', {}).get('Running', False),
                            'restart_policy': row['HostConfig'].get('RestartPolicy', {'Name': 'no'})}
                           for row in rows]}
        save_runtime_state(state)
    require(state['db'] == db['Id'], 'database identity changed since original fence')
    create_pending_activation_marker(plan, result, resume=resume)
    jobs = fence_host_jobs(stage / 'candidate' / plan['approved_candidate_sha'])
    # Restart=no fences Docker restarts as well as the current processes.
    for row in rows:
        if row['Config']['Labels']['com.docker.compose.service'] == 'nginx':
            run('docker', 'update', '--restart=no', row['Id'])
            run('docker', 'stop', '--time', '30', row['Id'])
    start_maintenance()
    verify_503()
    for row in rows:
        if row['Id'] != db['Id']:
            run('docker', 'update', '--restart=no', row['Id'])
            run('docker', 'stop', '--time', '30', row['Id'])
    # Collector rejects unknown network peers and every client/walsender. No
    # global network disconnection, foreign-container stop, or l4l action.
    collect_fence(allow_owned_clients=True)
    drain_owned_clients(db['Id'], rows)
    report = collect_fence()
    restrict_listener(db['Id'])
    require(sql(db['Id'], 'SELECT version_num FROM alembic_version') == plan['pre_schema'],
            'schema changed while fenced')
    verify_503()
    (ROOT / 'fence-observed.json').write_text(json.dumps({'report': report, 'host_jobs': jobs,
                                                        'db': db['Id']}, sort_keys=True))
    return db['Id']

def start_maintenance():
    config = ROOT / 'maintenance.conf'
    expected = ('events {}\nhttp { server { listen 80 default_server; '
                'add_header Retry-After 300 always; location / { return 503; } } }\n')
    if config.exists() or config.is_symlink():
        protected(config)
        require(config.read_text() == expected, 'maintenance config changed')
    else:
        with config.open('x') as target:
            target.write(expected)
    existing = run('docker', 'ps', '-aq', '--filter', 'name=^/' + MAINTENANCE + '$').split()
    if existing:
        require(len(existing) == 1, 'ambiguous maintenance identity')
        row = json.loads(run('docker', 'inspect', existing[0]))[0]
        require(row['Config']['Labels'].get('alphatrade.recovery') == 'maintenance' and
                row['Image'] == run('docker', 'image', 'inspect', '--format', '{{.Id}}', NGINX) and
                any(mount.get('Source') == str(config) and mount.get('Destination') == '/etc/nginx/nginx.conf'
                    and mount.get('RW') is False for mount in row['Mounts']),
                'maintenance container identity mismatch')
        run('docker', 'start', existing[0])
        return
    network = MAINTENANCE + '-ingress'
    networks = run('docker', 'network', 'ls', '-q', '--filter', 'name=^' + network + '$').split()
    if networks:
        observed = json.loads(run('docker', 'network', 'inspect', network))[0]
        require(observed.get('Internal') is False and
                observed.get('Labels', {}).get('alphatrade.recovery') == 'maintenance',
                'maintenance network identity mismatch')
    else:
        run('docker', 'network', 'create', '--opt', 'com.docker.network.bridge.enable_icc=false', '--label',
            'alphatrade.recovery=maintenance', network)
    run('docker', 'run', '-d', '--name', MAINTENANCE, '--restart=unless-stopped',
        '--network', network,
        '--label', 'alphatrade.recovery=maintenance', '--read-only',
        '--tmpfs', '/var/cache/nginx', '--tmpfs', '/var/run',
        '-p', INGRESS.removeprefix('http://') + ':80', '--mount',
        'type=bind,source=' + str(config) + ',target=/etc/nginx/nginx.conf,readonly',
        NGINX, 'nginx', '-g', 'daemon off;')

def compose(source, override, *args):
    return run('docker', 'compose', '--project-directory', str(APP),
               '--env-file', str(APP / '.env'), '--env-file',
               str(source / '.release.env'), '-p', 'ckc', '-f', str(source / 'docker-compose.yml'),
               '-f', str(source / 'docker-compose.prod.yml'), '-f', str(override), *args)

def isolated_migration(source, override, prepared, db, service, *, revision=None):
    from urllib.parse import urlsplit, urlunsplit
    require(sql(db, 'SHOW listen_addresses') == 'localhost', 'DB must remain loopback fenced')
    collect_fence()
    rendered = json.loads(compose(source, override, 'config', '--format', 'json'))['services'][service]
    require(not rendered.get('entrypoint'), 'unreviewed migration entrypoint')
    command = rendered.get('command') or []
    command = shlex.split(command) if isinstance(command, str) else command
    if service == 'migrate':
        require(command == ['alembic', '-c', '/code/alembic.ini', 'upgrade', 'head'],
                'migration command differs from the checked Alembic configuration')
    if revision is not None:
        require(service == 'migrate' and type(revision) is str and
                re.fullmatch('[0-9]{3}_[a-z0-9_]+', revision) is not None,
                'invalid explicit Alembic checkpoint')
        command = [*command[:-1], revision]
    environment = dict(rendered.get('environment', {}))
    if service == 'migrate':
        require(not ({'PATH', 'PYTHONPATH', 'PYTHONHOME', 'PYTHONUSERBASE'} & set(environment)),
                'migration environment can change the checked Python or Alembic imports')
    key = 'DATABASE_URL' if service == 'migrate' else 'AUTH_DATABASE_URL'
    parts = urlsplit(environment[key])
    require(parts.hostname == 'db' and parts.path == '/alphatrade', 'unexpected migration DB target')
    credentials = parts.netloc.rsplit('@', 1)[0]
    require('@' in parts.netloc, 'migration DB credentials missing')
    environment[key] = urlunsplit((parts.scheme, credentials + '@127.0.0.1:5432',
                                   parts.path, parts.query, parts.fragment))
    path = source.parent / (service + '-loopback.env')
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(descriptor, 'w') as target:
            for name, value in sorted(environment.items()):
                value = '' if value is None else str(value)
                require(re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', name) is not None and
                        '\n' not in value and '\r' not in value, 'invalid migration environment')
                target.write(name + '=' + value + '\n')
        args = ['docker', 'run', '--rm', '--network', 'container:' + db, '--env-file', str(path),
                '--label', 'com.docker.compose.project=' + PROJECT,
                '--label', 'com.docker.compose.service=' + service]
        args.append(prepared['sources']['candidate']['images'][service])
        args.extend(command)
        run(*args)
    finally:
        path.unlink(missing_ok=True)
    collect_fence()

def migrate_074_revisions(plan, result, source, override, prepared, db, stage, product_identity):
    """Future 074 path: separate commits under one uninterrupted writer fence."""
    require(plan.get('version') == 4 and canonical(plan) == result.get('plan_sha256'),
            '074 checkpoint plan binding mismatch')
    require(STATE_FILE is not None and STATE_FILE.parent == stage and
            runtime_state().get('db') == db and re.fullmatch('[0-9a-f]{64}', db) is not None,
            '074 checkpoint database identity mismatch')
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    require(spec is not None and spec.loader is not None, 'recovery validator unavailable')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    profile = module.plan_profile(4)
    chain = list(profile['migration_chain'])
    require(result.get('migration_chain') == chain and
            plan.get('pre_schema') == chain[0] and plan.get('target_schema') == chain[-1],
            '074 checkpoint chain differs from the reviewed profile')
    require(all(not (stage / ('migration-checkpoint-' + revision + '.json')).exists() and
                not (stage / ('migration-checkpoint-' + revision + '.json')).is_symlink()
                for revision in chain[1:]), '074 checkpoint evidence already exists; root review required')
    previous = chain[0]
    require(sql(db, 'SELECT version_num FROM alembic_version') == previous,
            '074 checkpoint execution requires the original pre-schema')
    for revision in chain[1:]:
        verify_503()
        collect_fence()
        require(sql(db, 'SELECT version_num FROM alembic_version') == previous,
                'schema changed between 074 checkpoints')
        isolated_migration(source, override, prepared, db, 'migrate', revision=revision)
        require(sql(db, 'SELECT version_num FROM alembic_version') == revision,
                'Alembic checkpoint did not commit the expected revision')
        observed = json.loads(sql(db, PRODUCT_IDENTITY_SQL))
        require(canonical(observed) == canonical(product_identity),
                'product identities changed at Alembic checkpoint; maintenance retained')
        collect_fence()
        verify_503()
        record = {'plan_sha256': result['plan_sha256'], 'database_container': db,
                  'from_revision': previous, 'revision': revision,
                  'product_identity': observed, 'observed_at': datetime.now(timezone.utc).isoformat()}
        write_private_file_once(stage / ('migration-checkpoint-' + revision + '.json'),
                                (json.dumps(record, sort_keys=True) + '\n').encode())
        previous = revision

def runtime_override(stage, role, prepared):
    images = prepared['sources'][role]['images']
    # Every buildable service uses the prepared immutable ID. No implicit build,
    # dependency start, migration, seeding or infrastructure recreation is allowed.
    path = stage / (role + '-runtime.json')
    services = {name: {'image': image} for name, image in images.items()}
    services['nginx']['volumes'] = [str(APP / 'nginx/ssl') + ':/etc/nginx/ssl:ro',
                                     str(APP / 'nginx/acme') + ':/var/www/certbot:ro']
    path.write_text(json.dumps({'services': services}))
    return path

def wait_public_release(candidate, domain):
    """Allow bounded startup time without accepting a partial or wrong release."""
    for attempt in range(30):
        try:
            statuses = [run('curl', '--max-time', '5', '--silent', '--output', '/dev/null',
                            '--write-out', '%{http_code}', '-H', 'Host: ' + host,
                            '-H', 'X-Forwarded-Proto: https', INGRESS + '/')
                        for host in (domain, 'admin.' + domain, 'superadmin.' + domain)]
            ready = json.loads(run('curl', '--fail', '--max-time', '5', '--silent',
                                   '-H', 'Host: api.' + domain,
                                   '-H', 'X-Forwarded-Proto: https',
                                   INGRESS + '/api/v1/health/ready'))
            if statuses == ['200'] * 3 and isinstance(ready, dict) and ready.get('release') == candidate:
                return
        except (ValueError, OSError, subprocess.SubprocessError):
            pass
        if attempt < 29:
            time.sleep(2)
    raise ValueError('public portal/readiness checks failed; maintenance retained')

def start_compatible(stage, role, prepared, db, plan, result):
    source = stage / role / prepared['sources'][role]['sha']
    override = runtime_override(stage, role, prepared)
    require(sql(db, 'SELECT version_num FROM alembic_version') == plan['target_schema'],
            'compatible release image requires the exact target schema')
    epoch = int(time.time())
    compose(source, override, 'up', '-d', '--no-build', '--no-deps',
            'rustfs', 'auth-service', 'app', 'worker', 'worker-media', 'worker-maintenance')
    require(compose(source, override, 'exec', '-T', 'app', 'python', '-c',
                    'from app.platform.auth.permissions import REGISTRY_VERSION; '
                    'assert REGISTRY_VERSION == ' + str(result['registry_version']) +
                    '; print(REGISTRY_VERSION)') == str(result['registry_version']),
            'target permission registry not verified')
    stable_samples = 0
    for attempt in range(60):
        services = {row['Config']['Labels']['com.docker.compose.service']: row for row in inventory()}
        stable = all(services.get(name, {}).get('State', {}).get('Running') and
                     services[name].get('RestartCount') == 0 for name in
                     ('app', 'auth-service', 'worker', 'worker-media', 'worker-maintenance'))
        healthy = all(services.get(name, {}).get('State', {}).get('Health', {}).get('Status') == 'healthy'
                      for name in ('app', 'auth-service'))
        identity = all(services.get(name, {}).get('Image') == prepared['sources'][role]['images'][name]
                       for name in ('app', 'auth-service', 'worker', 'worker-media', 'worker-maintenance'))
        heartbeat_count = sql(db, "SELECT count(DISTINCT worker_group) FROM worker_heartbeats "
                              "WHERE worker_group IN ('notification','media','maintenance') "
                              'AND heartbeat_at >= to_timestamp(' + str(epoch) + ')')
        if stable and healthy and identity and heartbeat_count == '3':
            stable_samples += 1
            if stable_samples >= 2:
                return source, override
        else:
            stable_samples = 0
        time.sleep(2)
    raise ValueError('compatible application health failed; maintenance retained')

def stop_writers():
    errors = []
    for row in inventory():
        if row['Config']['Labels']['com.docker.compose.service'] != 'db':
            for command in (('docker', 'update', '--restart=no', row['Id']),
                            ('docker', 'stop', '--time', '30', row['Id'])):
                try:
                    run(*command)
                except (ValueError, OSError, subprocess.SubprocessError) as exc:
                    errors.append(type(exc).__name__)
    require(not errors, 'one or more writers could not be fenced; lock retained')

def refence_listener():
    state = runtime_state()
    if not state.get('db'):
        return
    db = state['db']
    if run('docker', 'inspect', '--format', '{{.State.Running}}', db) != 'true':
        return  # A stopped DB is fenced; never start it blindly after failure.
    try:
        collect_fence()
        restrict_listener(db)
    except BaseException:
        run('docker', 'stop', '--time', '30', db)
        raise

def refence_host_jobs():
    if STATE_FILE and STATE_FILE.exists():
        fence_host_jobs(STATE_FILE.parent)

def refence():
    successful = True
    for operation in (stop_writers, start_maintenance, verify_503, refence_host_jobs, refence_listener):
        try:
            operation()
        except Exception:
            successful = False
            print('Fence recovery incomplete: ' + operation.__name__ + '; lock retained.',
                  file=sys.stderr, flush=True)
    return successful

def activate(plan, stage, prepared, db, result):
    try:
        return activate_steps(plan, stage, prepared, db, result)
    except BaseException:
        # Covers migration, rsync, static extraction, ingress, and signals.
        # Fail closed even when failure occurs after the application started.
        # Independent cleanup attempts ensure a broken stop does not skip 503.
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        refence()
        raise

def activate_steps(plan, stage, prepared, db, result):
    candidate = plan['approved_candidate_sha']
    source = stage / 'candidate' / candidate
    override = runtime_override(stage, 'candidate', prepared)
    collect_fence()
    verify_candidate_migration_image(plan, prepared)
    # Run checker normally; do not use the automatic-release mode, which rightly
    # rejects this incompatible release. The exact approved plan supplies the
    # target revision; the runner rehearses the complete migration and fallback.
    run('python3', str(source / 'scripts/check_migration_safety.py'), '--root', str(source))
    product_identity = (observe_product_identity(stage, plan, result, db, 'before')
                        if plan.get('version') == 4 else None)
    if plan.get('version') == 4:
        migrate_074_revisions(plan, result, source, override, prepared, db, stage, product_identity)
    else:
        isolated_migration(source, override, prepared, db, 'migrate')
    require(sql(db, 'SELECT version_num FROM alembic_version') == plan['target_schema'],
            'target schema not committed')
    if product_identity is not None:
        require(observe_product_identity(stage, plan, result, db, 'after-alembic') == product_identity,
                'product identities changed during migration; maintenance retained')
    isolated_migration(source, override, prepared, db, 'auth-migrate')
    if product_identity is not None:
        require(observe_product_identity(stage, plan, result, db, 'after-auth') == product_identity,
                'product identities changed during auth migration; maintenance retained')
    restore_listener(db)
    source, override = start_compatible(stage, 'candidate', prepared, db, plan, result)
    # Retain the previous source state and static image before exposure. The live
    # source tree stays at the last accepted release until every health and
    # restoration gate succeeds; automatic CD is blocked by the marker meanwhile.
    run('tar', '-czf', str(stage / 'pre-activation-files.tar.gz'), '--exclude=./.env',
        '--exclude=./deploy-backups', '--exclude=./backups', '--exclude=./db-data',
        '--exclude=./rustfs-data', '-C', str(APP), '.')
    # Public exposure remains an explicit final gate; old static assets are
    # retained on disk before any ingress container is replaced.
    previous = stage / 'previous-static'
    previous.mkdir(mode=0o700)
    old = plan['source_images']['pre_change']['nginx']
    holder = run('docker', 'create', '--label', 'com.docker.compose.project=ckc',
                 '--label', 'com.docker.compose.service=nginx', old)
    try:
        for directory in ('html', 'admin', 'super-admin'):
            run('docker', 'cp', holder + ':/usr/share/nginx/' + directory, str(previous / directory))
    finally:
        run('docker', 'rm', holder)
    merged = stage / 'served-static'
    merged.mkdir(mode=0o700)
    holder = run('docker', 'create', '--label', 'com.docker.compose.project=ckc',
                 '--label', 'com.docker.compose.service=nginx',
                 prepared['sources']['candidate']['images']['nginx'])
    try:
        for directory in ('html', 'admin', 'super-admin'):
            run('docker', 'cp', holder + ':/usr/share/nginx/' + directory, str(merged / directory))
            assets = previous / directory / 'assets'
            if assets.exists():
                for old_asset in assets.rglob('*'):
                    if old_asset.is_file() and not old_asset.is_symlink():
                        dest = merged / directory / 'assets' / old_asset.relative_to(assets)
                        if not dest.exists():
                            dest.parent.mkdir(parents=True, exist_ok=True)
                            shutil.copyfile(old_asset, dest)
    finally:
        run('docker', 'rm', holder)
    config = read_protected(override)
    config['services']['nginx']['volumes'] += [str(merged / name) + ':/usr/share/nginx/' + name + ':ro'
                                              for name in ('html', 'admin', 'super-admin')]
    override.write_text(json.dumps(config))
    domain = json.loads(compose(source, override, 'config', '--format', 'json'))['services']['app']['environment']['BASE_DOMAIN']
    run('docker', 'stop', MAINTENANCE)
    try:
        compose(source, override, 'up', '-d', '--no-build', '--no-deps', 'nginx')
        wait_public_release(candidate, domain)
    except (ValueError, OSError, subprocess.SubprocessError):
        for row in inventory():
            if row['Config']['Labels']['com.docker.compose.service'] == 'nginx':
                run('docker', 'stop', row['Id'])
        run('docker', 'start', MAINTENANCE)
        verify_503()
        raise
    # Host jobs execute scripts from APP. Synchronize the reviewed candidate
    # before starting any restored services so they cannot run old files against
    # the migrated schema. The pending marker continues to block automatic CD
    # until every health and restoration gate below has succeeded.
    run('rsync', '-a', '--delete', '--exclude=.env', '--exclude=.deployed-commit',
        '--exclude=deploy-backups/', '--exclude=backups/', '--exclude=nginx/ssl/',
        '--exclude=nginx/acme/', '--exclude=nginx/cache/',
        '--exclude=nginx/letsencrypt/', '--exclude=db-data/', '--exclude=rustfs-data/',
        str(source) + '/', str(APP) + '/')
    restore_observability(stage, source, override)
    restore_host_jobs()
    # Do not advance CD's migration baseline until every restoration gate has
    # succeeded. If either restore fails, the activation marker remains and the
    # previous identity still makes a later automatic CD reject migration 069.
    identity_temp = APP / '.deployed-commit.pending'
    descriptor = os.open(identity_temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as target:
        target.write(candidate + '\n')
        target.flush()
        os.fsync(target.fileno())
    os.replace(identity_temp, APP / '.deployed-commit')
    sync_directory(APP)
    clear_pending_activation_marker(plan, result)
    print(json.dumps({'status': 'activated', 'sha': candidate,
                      'host_jobs': 'prior recurring jobs restored; Neon remains paused pending DDL alignment'}), flush=True)

def restore_observability(stage, source, override):
    state = runtime_state()
    recurring = {'loki', 'vector', 'grafana', 'health-monitor', 'certbot'}
    services = sorted({row['service'] for row in state['containers']
                       if row['running'] and row['service'] in recurring})
    if services:
        compose(source, override, '--profile', 'observability', 'up', '-d', '--no-build', '--no-deps', *services)
        current = inventory()
        for service in services:
            require(any(row['Config']['Labels']['com.docker.compose.service'] == service and
                        row['State']['Running'] for row in current), 'observability service did not resume')
    current = inventory()
    for prior in state['containers']:
        if prior['service'] == 'db':
            continue
        matches = [row for row in current if row['Id'] == prior['id']]
        if not matches:
            matches = [row for row in current if row['Config']['Labels']['com.docker.compose.service'] == prior['service']]
        require(len(matches) <= 1, 'ambiguous service restart policy restoration')
        if matches:
            policy = prior['restart_policy']
            name = policy['Name'] or 'no'
            if name == 'on-failure' and policy.get('MaximumRetryCount', 0):
                name += ':' + str(policy['MaximumRetryCount'])
            run('docker', 'update', '--restart=' + name, matches[0]['Id'])

def hold_maintenance():
    print('Maintenance retained; shared deployment lock held. Root operator review required.',
          file=sys.stderr, flush=True)
    while True:
        time.sleep(30)

def interrupted(signum, frame):
    raise InterruptedError('operator signal; re-fence and retain maintenance')

def evidence(require_receipt=True):
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    plan = load_json(ROOT / 'input/plan.json', module)
    result = module.prepare_validation(plan)
    require(plan.get('recovery_mode') == 'forward_only_no_database_restore',
            'root plan must explicitly select forward-only without database restore')
    if require_receipt:
        receipt = load_json(ROOT / 'input/receipt.json', module)
        outputs = {}
        # The trusted validator derives the required measured cases from the
        # explicit plan mode. CLI flags cannot waive or select checks.
        for name in result['required_checks']:
            path = protected(ROOT / 'input' / (name + '.json'))
            require(stat.S_IMODE(path.stat().st_mode) == 0o600, 'measured output must be mode 0600')
            require(path.stat().st_size <= module.MAX_BYTES, 'oversized runner output')
            outputs[name] = path.read_bytes()
        evidence_result = module.validate_evidence(plan, receipt, outputs)
        result = {**result, **evidence_result}
    profile = module.plan_profile(plan['version'])
    require(plan['pre_change_sha'] == PRE, 'pre-change SHA must be deployed fad70')
    require(plan['post_schema_fallback_sha'] == profile['post_schema_fallback_sha'],
            'incompatible fallback')
    protected(APP / '.deployed-commit')
    require((APP / '.deployed-commit').read_text().strip() == PRE,
            'deployed identity changed; prepare a new plan')
    rp = plan['recovery_point']
    metadata = load_json(Path('/var/lib/ckc-backup/recovery-points') / (rp['id'] + '.json'), module)
    require(metadata.get('status') == 'verified' and
            metadata.get('applicationReleaseSha') == PRE and
            metadata.get('database', {}).get('migrationHead') == plan['pre_schema'] and
            metadata.get('database', {}).get('checksum') == rp['database_checksum'] and
            metadata.get('media', {}).get('manifestChecksum') == rp['media_manifest_checksum'],
            'Recovery Point metadata identity mismatch')
    fresh_recovery_point(metadata)
    return plan, result

def fresh_recovery_point(metadata, now=None):
    require(metadata.get('database', {}).get('archiveAvailable') is True,
            'Recovery Point database archive is unavailable')
    now = now or datetime.now(timezone.utc)
    created = metadata.get('createdAt')
    require(type(created) is str, 'Recovery Point creation timestamp is missing')
    try:
        timestamp = datetime.fromisoformat(created.replace('Z', '+00:00'))
        require(timestamp.utcoffset() is not None, 'Recovery Point timestamp must include timezone')
        timestamp = timestamp.astimezone(timezone.utc)
        age = (now - timestamp).total_seconds()
    except (ValueError, OverflowError) as exc:
        raise ValueError('Recovery Point creation timestamp is invalid') from exc
    require(0 <= age <= 90 * 60, 'Recovery Point must be verified within the past 90 minutes')

    component_reports = (
        ('database.completedAt', metadata.get('database', {}).get('completedAt'), 5400),
        ('media.completedAt', metadata.get('media', {}).get('completedAt'), 1800),
        ('verification.backupCompletedAt',
         metadata.get('verification', {}).get('backupCompletedAt'), 90000),
        ('verification.mediaReferencesCompletedAt',
         metadata.get('verification', {}).get('mediaReferencesCompletedAt'), 90000),
    )
    for label, completed, max_age in component_reports:
        require(type(completed) is str, label + ' timestamp is missing')
        try:
            completed_at = datetime.fromisoformat(completed.replace('Z', '+00:00'))
            require(completed_at.utcoffset() is not None,
                    label + ' timestamp must include timezone')
            completed_at = completed_at.astimezone(timezone.utc)
        except (ValueError, OverflowError) as exc:
            raise ValueError(label + ' timestamp is invalid') from exc
        component_age = (now - completed_at).total_seconds()
        require(0 <= component_age <= max_age,
                label + ' report is stale or future-dated')
        require(completed_at <= timestamp,
                label + ' report postdates the Recovery Point record')

def archive(sha, destination):
    repo = protected(ROOT / 'source.git', directory=True)
    require(run('git', '--git-dir=' + str(repo), 'rev-parse', sha + '^{commit}') == sha,
            'source commit mismatch')
    target = destination / (sha + '.tar')
    run('git', '--git-dir=' + str(repo), 'archive', '--format=tar',
        '--output=' + str(target), sha)
    source = destination / sha
    source.mkdir(mode=0o700)
    with tarfile.open(target) as stream:
        # Git source must not introduce link escape paths into the build tree.
        for item in stream.getmembers():
            require(not item.issym() and not item.islnk() and
                    (item.isfile() or item.isdir()) and
                    not Path(item.name).is_absolute() and '..' not in Path(item.name).parts,
                    'unsafe source archive member')
        stream.extractall(source, filter='data')
    return source, hashlib.sha256(target.read_bytes()).hexdigest()

def prepare(plan, result, bootstrap=False):
    require(type(plan.get('version')) is int, 'release profile version required')
    require(result.get('plan_version', plan['version']) == plan['version'],
            'build and reviewed plan profiles differ')
    assert_post_schema_fallback_boundary(plan, result)
    if not bootstrap:
        # Bind already-built images; rebuilding can change immutable IDs even
        # for identical source. Rehearsal and activation use these exact IDs.
        built = ROOT / ('build-' + plan['approved_candidate_sha'])
        manifest = read_protected(built / 'build.json')
        require(manifest.get('profile_version') == plan['version'] and
                manifest.get('candidate_sha') == plan['approved_candidate_sha'] and
                manifest.get('post_schema_fallback_sha') == plan['post_schema_fallback_sha'],
                'bootstrapped source profile does not match reviewed plan')
        for role in ('candidate', 'pre_change', 'post_schema_fallback'):
            if plan['version'] >= 2:
                require(set(manifest['sources'][role]['images']) ==
                        set(plan['source_images'][role]),
                        'unbound or unexpected bootstrapped image')
            for name, expected in plan['source_images'][role].items():
                require(manifest['sources'][role]['images'].get(name) == expected,
                        'plan does not bind bootstrapped images')
                require(run('docker', 'image', 'inspect', '--format', '{{.Id}}', expected) == expected,
                        'rehearsal image missing')
        stage = ROOT / ('prepared-' + result['plan_sha256'])
        stage.mkdir(mode=0o700)
        for role in ('candidate', 'pre_change', 'post_schema_fallback'):
            shutil.copytree(built / role, stage / role, symlinks=False)
        (stage / 'prepared.json').write_text(json.dumps({**result, 'sources': manifest['sources']}, sort_keys=True))
        print(json.dumps({'status': 'prepared_only', 'directory': str(stage),
                          'activation_authorized': False}))
        return
    # Exclusive creation prevents replacing evidence from an earlier preparation.
    stage = ROOT / ('build-' + plan['approved_candidate_sha'])
    stage.mkdir(mode=0o700)
    records = {}
    protected(APP / '.env')
    # Retain exact pre-change source for manual recovery. No source tree flip,
    # production backup pruning, image pruning or previous-static-asset deletion.
    pre = stage / 'pre_change'
    pre.mkdir(mode=0o700)
    pre_sha = plan['pre_change_sha']
    _, checksum = archive(pre_sha, pre)
    for expected in plan['source_images']['pre_change'].values():
        require(run('docker', 'image', 'inspect', '--format', '{{.Id}}', expected) == expected,
                'pre-change immutable image missing')
    records['pre_change'] = {'sha': pre_sha, 'archive_sha256': checksum,
                             'images': plan['source_images']['pre_change']}
    for role in ('candidate', 'post_schema_fallback'):
        sha = (plan['approved_candidate_sha'] if role == 'candidate'
               else plan['post_schema_fallback_sha'])
        work = stage / role
        work.mkdir(mode=0o700)
        source, checksum = archive(sha, work)
        run('python3', str(source / 'scripts/check_migration_safety.py'), '--root', str(source))
        run('python3', str(source / 'scripts/check_migration_safety.py'), '--root', str(source),
            '--database-revision', plan['target_schema'])
        release = source / '.release.env'
        release.write_text('RELEASE_SHA=' + sha + '\nAPP_VERSION=1.0.0\n')
        # Override every buildable service image, including the explicit nginx
        # production tag. Build never retags the current production image.
        base = ['docker', 'compose', '--env-file', str(APP / '.env'),
                '--env-file', str(release), '-p', 'ckc-recovery-build',
                '-f', str(source / 'docker-compose.yml'),
                '-f', str(source / 'docker-compose.prod.yml')]
        config = json.loads(run(*base, 'config', '--format', 'json'))
        images = {name: {'image': 'ckc-recovery-' + role.replace('_', '-') + '-' + name + ':' + sha}
                  for name, service in config['services'].items() if 'build' in service}
        if plan['version'] >= 2:
            expected_images = set(result.get('image_sets', {}).get(role, []))
            require(expected_images and set(images) == expected_images,
                    'buildable service image set differs from reviewed plan')
        override = work / 'images.json'
        override.write_text(json.dumps({'services': images}))
        build = [*base, '-f', str(override)]
        run(*build, 'build')
        ids = {name: run('docker', 'image', 'inspect', '--format', '{{.Id}}',
                         entry['image']) for name, entry in images.items()}
        records[role] = {'sha': sha, 'archive_sha256': checksum, 'images': ids}
    (stage / 'build.json').write_text(json.dumps({
        'profile_version': plan['version'],
        'candidate_sha': plan['approved_candidate_sha'],
        'post_schema_fallback_sha': plan['post_schema_fallback_sha'],
        'sources': records,
    }, sort_keys=True))
    print(json.dumps({'status': 'build_only', 'directory': str(stage),
                      'activation_authorized': False}))

def bootstrap_build():
    request = read_protected(ROOT / 'input/build-request.json')
    require(set(request) == {'action', 'profile_version', 'approved_candidate_sha'} and
            request['action'] == 'BUILD_IMMUTABLE_RELEASE_INPUTS' and
            type(request['profile_version']) is int and request['profile_version'] in (1, 2, 3, 4) and
            re.fullmatch('[0-9a-f]{40}', request['approved_candidate_sha']) is not None,
            'exact root-reviewed candidate build request required')
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    profile = module.plan_profile(request['profile_version'])
    protected(APP / '.deployed-commit')
    require((APP / '.deployed-commit').read_text().strip() == PRE, 'pre-change release mismatch')
    observed = {}
    for row in inventory():
        service = row['Config']['Labels']['com.docker.compose.service']
        if service in {'app', 'auth-service', 'nginx'}:
            require(service not in observed, 'ambiguous pre-change service image')
            observed[service] = row['Image']
    require(set(observed) == {'app', 'auth-service', 'nginx'}, 'missing pre-change image identity')
    plan = {
        'version': request['profile_version'],
        'approved_candidate_sha': request['approved_candidate_sha'],
        'pre_change_sha': PRE,
        'pre_schema': profile['pre_schema'],
        'target_schema': profile['target_schema'],
        'post_schema_fallback_sha': profile['post_schema_fallback_sha'],
        'source_images': {'pre_change': observed},
    }
    result = {
        'plan_version': request['profile_version'],
        'image_sets': {
            role: list(services) for role, services in profile['image_sets'].items()
        },
        'compatible_source_diff_allowlist': list(profile['compatible_source_diff_allowlist']),
    }
    prepare(plan, result, bootstrap=True)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=('steps', 'build', 'validate', 'prepare',
                                          'activate', 'resume'))
    args = parser.parse_args()
    if args.phase == 'steps':
        print(STEPS)
        return 0
    require(os.geteuid() == 0, 'explicit root operator required')
    protected(ROOT, directory=True)
    descriptor = os.open(ROOT / 'operator.lock', os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as lock:
        protected(ROOT / 'operator.lock')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        protected(LOCK.parent, directory=True)
        shared_fd = os.open(LOCK, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(shared_fd, 'w') as shared:
            protected(LOCK)
            fcntl.flock(shared, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.phase == 'build':
                bootstrap_build()
                return 0
            plan, result = evidence(require_receipt=args.phase != 'prepare')
            if args.phase == 'validate':
                print(json.dumps(result, sort_keys=True))
            elif args.phase == 'prepare':
                prepare(plan, result)
            else:
                stage, prepared = activation_gate(plan, result)
                # An unfenceable command-line override must reject before the
                # failure-maintenance block, which deliberately stops writers.
                preflight_listener()
                resume = args.phase == 'resume'
                if resume:
                    prepare_activation_resume(plan, result, stage)
                # Once fencing starts, errors never release the shared lock or
                # silently unmask host jobs. Root intervention is explicit.
                try:
                    signal.signal(signal.SIGINT, interrupted)
                    signal.signal(signal.SIGTERM, interrupted)
                    db = fence(plan, stage, result, resume=resume)
                    activate(plan, stage, prepared, db, result)
                    return 0
                except BaseException:
                    print('Fencing/activation failed; no automatic data restore.', file=sys.stderr)
                    # A signal while fencing must also stop any remaining
                    # writers, even if activation has not yet begun.
                    signal.signal(signal.SIGINT, signal.SIG_IGN)
                    signal.signal(signal.SIGTERM, signal.SIG_IGN)
                    refence()
                hold_maintenance()
    return 0

if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, subprocess.SubprocessError) as exc:
        # Never expose command output, rendered Compose secrets, or provider data.
        print('Recovery-controlled release blocked: ' +
              (str(exc) if isinstance(exc, ValueError) else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
PY
