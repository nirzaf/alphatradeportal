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
import io
import ipaddress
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
POST_SCHEMA_RECREATED_WRITERS = frozenset({
    'app', 'auth-service', 'worker', 'worker-media', 'worker-maintenance',
})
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
INVENTORY_SUPERVISOR_TEMPLATE = Path('/etc/systemd/system/ckc-inventory-activation@.service')
INVENTORY_SUPERVISOR_SHA256 = '904610ba841981fea7beb38990eee27914cf069388766f5e994a6aa38ae38c6f'
INVENTORY_RECOVERY_POINT_DIRECTORY = Path('/var/lib/ckc-backup/recovery-points')
INVENTORY_QUALIFICATION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60
INVENTORY_QUALIFICATION_SCENARIOS = (
    'systemd_supervision', 'docker_writer_fence', 'unknown_host_writer_rejection',
    'lock_contention', 'process_termination',
    'interrupted_opening', 'resume_after_interruption', 'recovery_point_restore',
    'compatible_fallback_restore', 'database_recovery', 'service_restart',
    'service_restoration', 'host_reboot_recovery',
    'normal_cd_prepared_plan', 'normal_cd_active_marker',
)
INVENTORY_OPENING_TOOL = APP / 'scripts/initialize_inventory_ledger.py'
STEPS = '''Operator phases: build, prepare, validate, activate, resume.
Profile 6 (077 to 079 via 078) is a local rehearsal only.
Profiles 7 and 8 require candidate-only images, disabled WhatsApp and a fresh root review.
Profile 8 accepts only the reviewed 079 source or a fenced exact-candidate 080 resume.
build reads input/build-request.json (action BUILD_IMMUTABLE_RELEASE_INPUTS,
profile_version and approved_candidate_sha); emits build-SHA/build.json before any plan or rehearsal.
prepare binds the reviewed plan to these exact IDs without rebuilding.
validate requires the full measured forward-only rehearsal.
resume continues a prior activation only from either its exact fenced state
(public maintenance, app containers stopped and loopback DB) or the exact original
pre-fence container/restart-policy/listener snapshot at the reviewed pre-schema.
For profile 5, an explicit resume_post_schema plan may continue only from the
already-fenced target schema, with all application containers stopped; it verifies
077 and never reruns the main migration. In the pre-schema case, the locked path
re-establishes the fence before migration.
It preserves the prior marker before binding the exact new reviewed plan; it never
clears a pending activation. Saved host-unit definitions are checked and retained.
The schema-074 profile requires complete isolated evidence and a protected
069-to-074 continuation with fresh recovery evidence and live writer fencing.
The schema-077 profile starts at the exact deployed 076 release and has no
older post-schema application fallback: it may continue with the exact reviewed
candidate only, or remain in 503 maintenance with all writers fenced.
Activate performs fencing and activation in one lock-holding process. Any failure
after maintenance starts retains the lock and maintenance until operator review.
Activation requirements and sequence:
1. Authenticate root-owned rehearsal outputs against plan-contract.json, exact
   archive SHAs, image IDs, Recovery Point metadata for the profile's deployed
   source/schema (058 for profiles 1-4; exact 076 release plus schema 076 for a
   new profile-5 activation, or schema 077 for an explicit activation-only resume), and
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
6. Run the migration checker and profile-bound migration commands
   with pinned images. Never run the automatic deployment wrapper to bypass policy.
7. Only after all gates switch immutable sources/images. On failure retain 503
   and all writers fenced until root review. Profiles 1-4 use only their exact
   qualified post-schema image; profile 5 after 077 may start only the exact
   reviewed candidate. No older binary may write against 077. No database
   restore or automatic application rollback is performed.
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
    completed = subprocess.run(args, check=False, stdin=subprocess.DEVNULL,
                               capture_output=True, text=True)
    if completed.returncode:
        raise RecoveryCommandError(completed.returncode, recovery_operation(args),
                                   completed.stderr)
    return completed.stdout.strip()

def recovery_operation(args):
    """Return a low-risk operation label without echoing paths or arguments."""
    if not args:
        return 'external command'
    executable = Path(str(args[0])).name
    values = [str(value) for value in args[1:]]
    if executable == 'docker' and values:
        if values[0] == 'compose':
            action = next((value for value in values[1:]
                           if value in {'build', 'config', 'exec', 'images', 'logs',
                                        'ps', 'run', 'start', 'stop', 'up', 'down'}), None)
            return 'docker compose' + (' ' + action if action else '')
        if values[0] in {'image', 'container', 'network', 'volume'} and len(values) > 1:
            return 'docker ' + values[0] + ' ' + values[1]
        return 'docker ' + values[0]
    if executable == 'git':
        action = next((value for value in values
                       if value in {'archive', 'cat-file', 'diff', 'merge-base',
                                    'rev-parse', 'show-ref', 'status'}), None)
        return 'git' + (' ' + action if action else '')
    if executable.startswith('python') and values and values[0].endswith('.py'):
        return executable + ' ' + Path(values[0]).name
    return executable

def sanitize_command_diagnostic(value):
    text = str(value or '')
    text = re.sub(r'(?i)([a-z][a-z0-9+.-]*://)[^/@\s]+@', r'\1[REDACTED]@', text)
    text = re.sub(r'(?i)\bBearer\s+[^\s,;]+', 'Bearer [REDACTED]', text)
    text = re.sub(
        r'(?i)\b([A-Z0-9_]*(?:PASSWORD|PASSWD|TOKEN|SECRET|API[_-]?KEY|DATABASE_URL|DSN)'
        r'[A-Z0-9_]*\s*[=:]\s*)("[^"]*"|\'[^\']*\'|[^\s,;]+)',
        r'\1[REDACTED]', text)
    text = ''.join(char if char in '\n\t' or 32 <= ord(char) < 127 else '?' for char in text)
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return ' | '.join(lines[-8:])[-1200:] or 'no diagnostic output'

class RecoveryCommandError(subprocess.CalledProcessError):
    """Subprocess failure with bounded, credential-redacted operator diagnostics."""

    def __init__(self, returncode, operation, stderr):
        self.operation = operation
        super().__init__(returncode, operation,
                         stderr=sanitize_command_diagnostic(stderr))

    def __str__(self):
        return (f'recovery operation failed: operation={self.operation}; '
                f'exit_code={self.returncode}; detail={self.stderr}')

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

def read_protected(path, *, max_bytes=262144):
    protected(path)
    if path.is_relative_to(ROOT / 'input'):
        require(stat.S_IMODE(path.stat().st_mode) == 0o600, 'operator input must be mode 0600')
    require(path.stat().st_size <= max_bytes, 'oversized operator input')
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

def inventory_recovery_point(manifest, *, now=None):
    path = INVENTORY_RECOVERY_POINT_DIRECTORY / (manifest['recovery_point_id'] + '.json')
    metadata = read_protected(path)
    require(type(metadata) is dict and metadata.get('recoveryPointId') == manifest['recovery_point_id'] and
            metadata.get('status') == 'verified' and
            metadata.get('applicationReleaseSha') == manifest['deployed_sha'],
            'unverified inventory recovery point')
    db_backup, media, verification = metadata.get('database'), metadata.get('media'), metadata.get('verification')
    require(type(db_backup) is dict and db_backup.get('archiveAvailable') is True and
            db_backup.get('migrationHead') == manifest['schema_revision'] and
            type(db_backup.get('checksum')) is str and re.fullmatch('[0-9a-f]{64}', db_backup['checksum']) and
            type(media) is dict and media.get('appendPreserving') is True and
            type(media.get('manifestChecksum')) is str and re.fullmatch('[0-9a-f]{64}', media['manifestChecksum']) and
            type(verification) is dict and verification.get('mediaReferencesStatus') == 'success',
            'incomplete inventory recovery point')
    fresh_recovery_point(metadata, now=now)
    return path, metadata

def inventory_preflight():
    """Observe a new opening only; does not acquire a fence or modify host state."""
    manifest = read_protected(ROOT / 'input/inventory-activation.json')
    required = {'version', 'opening_plan_sha256', 'deployed_sha', 'schema_revision',
                'database', 'system_identifier', 'recovery_point_id', 'fallback_sha'}
    require(type(manifest) is dict and set(manifest) == required and
            type(manifest['version']) is int and manifest['version'] == 1,
            'invalid inventory activation manifest')
    for key in ('deployed_sha', 'fallback_sha'):
        require(type(manifest[key]) is str and re.fullmatch('[0-9a-f]{40}', manifest[key]),
                'invalid inventory release identity')
    require(type(manifest['opening_plan_sha256']) is str and
            re.fullmatch('[0-9a-f]{64}', manifest['opening_plan_sha256']),
            'invalid opening plan hash')
    require(type(manifest['schema_revision']) is str and
            re.fullmatch('[0-9]{3}_[a-z0-9_]+', manifest['schema_revision']),
            'invalid inventory schema identity')
    require(type(manifest['database']) is str and
            re.fullmatch('[A-Za-z0-9_]{1,63}', manifest['database']) and
            type(manifest['system_identifier']) is str and
            re.fullmatch('[1-9][0-9]{0,19}', manifest['system_identifier']),
            'invalid inventory database identity')
    require(type(manifest['recovery_point_id']) is str and
            re.fullmatch('RP-[0-9]{8}-[0-9]{6}', manifest['recovery_point_id']),
            'invalid inventory recovery point')
    opening_path = ROOT / 'input/inventory-opening.json'
    opening = read_protected(opening_path, max_bytes=16 * 1024 * 1024)
    require(type(opening) is dict, 'invalid opening plan')
    plan_fields = {'format_version', 'database', 'schema_revision', 'system_identifier', 'products'}
    require(set(opening) <= plan_fields | {'plan_hash', 'summary', 'generated_at', 'mode'} and
            plan_fields <= set(opening), 'invalid opening plan fields')
    core = {key: opening[key] for key in plan_fields}
    require(type(core['format_version']) is int and core['format_version'] == 2 and
            type(core['products']) is list and len(core['products']) <= 100000 and
            opening.get('plan_hash') == manifest['opening_plan_sha256'] and
            canonical(core) == manifest['opening_plan_sha256'], 'opening plan hash mismatch')
    require(all(core[key] == manifest[key] for key in ('database', 'schema_revision', 'system_identifier')),
            'opening plan database identity mismatch')
    ids = []
    for product in core['products']:
        require(type(product) is dict and type(product.get('product_id')) is int and
                product['product_id'] > 0 and product.get('exceptions') == [] and
                type(product.get('initialized')) is bool, 'invalid opening product')
        ids.append(product['product_id'])
    require(ids == sorted(set(ids)), 'invalid opening product scope')
    # A recent metadata record cannot make its database, media, or verification
    # reports fresh. Apply the same component checks as the release operator.
    inventory_recovery_point(manifest)
    protected(APP / '.deployed-commit')
    require((APP / '.deployed-commit').read_text().strip() == manifest['deployed_sha'],
            'inventory deployed release mismatch')
    require(not PENDING_MARKER.exists() and not PENDING_MARKER.is_symlink(),
            'an earlier controlled activation still needs operator review')
    # The reviewed source rollback target must exist independently of backups.
    source_repository = protected(ROOT / 'source.git', directory=True)
    run('git', '--git-dir=' + str(source_repository), 'cat-file', '-e', manifest['fallback_sha'] + '^{commit}')
    rows = inventory()
    apps = [row for row in rows if row['Config']['Labels']['com.docker.compose.service'] == 'app'
            and row.get('State', {}).get('Running')]
    require(len(apps) == 1, 'running inventory application not uniquely identified')
    app = apps[0]['Id']
    require(run('docker', 'exec', app, 'python', '-c',
                'import os; print(os.environ.get("RELEASE_SHA", ""))') == manifest['deployed_sha'],
            'running application release mismatch')
    live = json.loads(run('docker', 'exec', app, 'python', 'scripts/initialize_inventory_ledger.py'))
    require(type(live) is dict and live.get('mode') == 'read_only' and
            live.get('plan_hash') == manifest['opening_plan_sha256'] and
            all(live.get(key) == core[key] for key in plan_fields),
            'live opening plan differs from approved plan')
    db = next(row for row in rows if row['Config']['Labels']['com.docker.compose.service'] == 'db')
    require(sql(db['Id'], "SELECT count(*) FROM system_settings WHERE key='enable_inventory' "
                "AND value::jsonb='false'::jsonb") == '1',
            'inventory requires one explicit disabled setting')
    return {'status': 'preflight_incomplete', 'operation_sha256': canonical(manifest),
            'opening_plan_sha256': manifest['opening_plan_sha256'],
            'release_sha': manifest['deployed_sha'], 'schema_revision': manifest['schema_revision'],
            'recovery_point_id': manifest['recovery_point_id'], 'products': len(ids),
            'writer_fence': 'not_checked', 'activation_authorized': False,
            'limitation': 'Read-only observation; restore proof, compatible fallback, lock ownership and live fencing remain required.'}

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

def inventory_supervisor_is_safe(name, properties):
    phases = {'ckc-inventory-activation@start.service': 'start',
              'ckc-inventory-activation@resume.service': 'resume'}
    phase = phases.get(name)
    if phase is None or properties.get('FragmentPath') != str(INVENTORY_SUPERVISOR_TEMPLATE) or \
            properties.get('DropInPaths', '').strip():
        return False
    start = [str(OPERATOR), 'inventory-' + phase]
    stop = [str(OPERATOR), 'inventory-emergency-refence']
    if (systemd_exec_paths(properties.get('ExecStart', '')) != [start[0]] or
            systemd_exec_argvs(properties.get('ExecStart', '')) != [start] or
            systemd_exec_paths(properties.get('ExecStopPost', '')) != [stop[0]] or
            systemd_exec_argvs(properties.get('ExecStopPost', '')) != [stop]):
        return False
    ignored = {'FragmentPath', 'DropInPaths', 'ExecStart', 'ExecStopPost'}
    if any(value for key, value in properties.items() if key not in ignored):
        return False
    try:
        protected(INVENTORY_SUPERVISOR_TEMPLATE)
        if hashlib.sha256(INVENTORY_SUPERVISOR_TEMPLATE.read_bytes()).hexdigest() != INVENTORY_SUPERVISOR_SHA256:
            return False
        for field, expected in (('Type', 'oneshot'), ('User', 'root'), ('KillMode', 'control-group'),
                                ('TimeoutStartUSec', 'infinity'), ('TimeoutStopUSec', 'infinity')):
            if run('systemctl', 'show', name, '--property=' + field, '--value') != expected:
                return False
    except (OSError, ValueError, subprocess.SubprocessError):
        return False
    return True

def require_inventory_supervisor(phase):
    require(phase in {'start', 'resume'}, 'invalid inventory supervisor phase')
    unit = 'ckc-inventory-activation@' + phase + '.service'
    require(inventory_supervisor_is_safe(unit, systemd_property_values(unit)) and
            run('systemctl', 'show', unit, '--property=MainPID', '--value') == str(os.getpid()) and
            run('systemctl', 'show', unit, '--property=ActiveState', '--value') in {'activating', 'active'},
            'inventory activation requires the reviewed systemd supervisor')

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

INVENTORY_CHECKPOINT_PHASES = ('fenced', 'opened', 'reconciled', 'enabled', 'restoring', 'verified', 'restored')

def inventory_stage_plan(manifest, stage, *, prepare=False):
    """Bind the approved plan to this operation; never replace it on resume."""
    protected(stage, directory=True)
    require(stat.S_IMODE(stage.stat().st_mode) == 0o700, 'inventory stage must be mode 0700')
    require(type(manifest) is dict, 'invalid inventory operation manifest')
    manifest_path = stage / 'inventory-manifest.json'
    plan_path = stage / 'inventory-opening.json'
    if prepare:
        opening = read_protected(ROOT / 'input/inventory-opening.json', max_bytes=16 * 1024 * 1024)
    else:
        opening = read_protected(plan_path, max_bytes=16 * 1024 * 1024)
    fields = {'format_version', 'database', 'schema_revision', 'system_identifier', 'products'}
    require(type(opening) is dict and fields <= set(opening) and
            type(opening['products']) is list and
            opening.get('plan_hash') == manifest.get('opening_plan_sha256') and
            canonical({key: opening[key] for key in fields}) == manifest.get('opening_plan_sha256') and
            all(opening[key] == manifest.get(key) for key in ('database', 'schema_revision', 'system_identifier')),
            'inventory staged plan identity mismatch')
    if prepare:
        for path, value in ((manifest_path, manifest), (plan_path, opening)):
            if not path.exists() and not path.is_symlink():
                write_private_file_once(path, (json.dumps(value, sort_keys=True, separators=(',', ':'),
                                                          allow_nan=False) + '\n').encode())
            require(read_protected(path, max_bytes=16 * 1024 * 1024) == value and
                    stat.S_IMODE(path.stat().st_mode) == 0o600,
                    'inventory staged input conflicts with approved operation')
    else:
        require(read_protected(manifest_path) == manifest and
                stat.S_IMODE(manifest_path.stat().st_mode) == 0o600 and
                stat.S_IMODE(plan_path.stat().st_mode) == 0o600,
                'inventory staged operation identity mismatch')
    return opening

def inventory_resume_observation(manifest, stage, *, allow_offline=False):
    """Check the original operation and cohort without claiming a live fence."""
    inventory_stage_plan(manifest, stage)
    marker = read_protected(PENDING_MARKER)
    require(type(marker) is dict and marker.get('status') == 'activation_in_progress' and
            marker.get('operation_kind') == 'inventory_opening' and
            marker.get('plan_sha256') == canonical(manifest) and
            marker.get('candidate_sha') == manifest.get('deployed_sha') and
            marker.get('pre_change_sha') == manifest.get('deployed_sha') and
            marker.get('target_schema') == manifest.get('schema_revision'),
            'inventory resume marker mismatch')
    deployed = protected(APP / '.deployed-commit')
    require(deployed.read_text().strip() == manifest.get('deployed_sha'),
            'inventory resume release changed')
    state_path = stage / 'runtime-state.json'
    state = read_protected(state_path)
    require(stat.S_IMODE(state_path.stat().st_mode) == 0o600 and type(state) is dict and
            type(state.get('containers')) is list and state['containers'] and
            type(state.get('listener')) is dict, 'inventory resume snapshot unavailable')
    saved = {}
    for row in state['containers']:
        require(type(row) is dict and type(row.get('id')) is str and
                re.fullmatch('[0-9a-f]{64}', row['id']) and row['id'] not in saved and
                type(row.get('service')) is str and type(row.get('image')) is str and
                re.fullmatch('sha256:[0-9a-f]{64}', row['image']) and
                type(row.get('running')) is bool and type(row.get('restart_policy')) is dict,
                'inventory resume snapshot invalid')
        saved[row['id']] = row
    current = inventory()
    require(type(current) is list and len(current) == len(saved), 'inventory resume cohort changed')
    seen = set()
    for row in current:
        identifier = row.get('Id')
        require(identifier in saved and identifier not in seen and
                row.get('Image') == saved[identifier]['image'] and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.service') == saved[identifier]['service'],
                'inventory resume container identity changed')
        seen.add(identifier)
    db = state.get('db')
    require(db in saved and saved[db]['service'] == 'db' and
            sum(row['service'] == 'db' for row in saved.values()) == 1,
            'inventory resume database container unavailable')
    database_row = next(row for row in current if row['Id'] == db)
    running = database_row.get('State', {}).get('Running')
    require(type(running) is bool, 'inventory resume database state unavailable')
    networks = database_row.get('NetworkSettings', {}).get('Networks')
    if allow_offline:
        require(type(networks) is dict, 'inventory resume database networks unavailable')
    if allow_offline and (not running or networks == {}):
        require(read_protected(PENDING_MARKER) == marker, 'inventory resume marker changed during observation')
        return {'status': 'offline_database_recovery_required', 'database_container': db,
                'operation_sha256': canonical(manifest), 'writer_fence': 'not_checked'}
    require(running, 'inventory resume database container unavailable')
    if allow_offline:
        saved_network = state.get('db_network')
        require(type(saved_network) is dict and type(saved_network.get('name')) is str and
                set(networks) == {saved_network['name']}, 'inventory resume database network changed')
        endpoint = networks[saved_network['name']]
        require(type(endpoint) is dict and endpoint.get('NetworkID') == saved_network.get('id') and
                endpoint.get('IPAddress') == saved_network.get('address') and
                type(endpoint.get('Aliases')) is list and
                type(saved_network.get('aliases')) is list and
                set(endpoint['Aliases']) == set(saved_network['aliases']),
                'inventory resume database endpoint changed')
    require(sql(db, 'SELECT current_database()') == manifest.get('database') and
            sql(db, 'SELECT version_num FROM alembic_version') == manifest.get('schema_revision') and
            sql(db, 'SELECT system_identifier::text FROM pg_catalog.pg_control_system()') == manifest.get('system_identifier'),
            'inventory resume database identity changed')
    require(read_protected(PENDING_MARKER) == marker, 'inventory resume marker changed during observation')
    return {'status': 'refencing_required', 'database_container': db,
            'operation_sha256': canonical(manifest), 'writer_fence': 'not_checked'}

def inventory_resume_preflight():
    """Locate the original protected operation without modifying its marker or services."""
    marker = read_protected(PENDING_MARKER)
    require(type(marker) is dict and marker.get('operation_kind') == 'inventory_opening' and
            type(marker.get('plan_sha256')) is str and
            re.fullmatch('[0-9a-f]{64}', marker['plan_sha256']),
            'inventory resume marker unavailable')
    stage = ROOT / ('inventory-' + marker['plan_sha256'])
    protected(stage, directory=True)
    manifest = read_protected(stage / 'inventory-manifest.json')
    require(type(manifest) is dict and canonical(manifest) == marker['plan_sha256'],
            'inventory resume manifest mismatch')
    return inventory_resume_observation(manifest, stage)

def inventory_emergency_refence():
    """Re-establish the existing fence after an interrupted inventory operation.

    The caller must hold the operator and deployment locks. A missing marker is
    a no-op; changed identities require review before touching any container.
    """
    global NGINX, STATE_FILE
    if not PENDING_MARKER.exists() and not PENDING_MARKER.is_symlink():
        return {'status': 'no_pending_inventory_operation'}
    marker = read_protected(PENDING_MARKER)
    operation = marker.get('plan_sha256') if type(marker) is dict else None
    require(type(marker) is dict and marker.get('status') == 'activation_in_progress' and
            marker.get('operation_kind') == 'inventory_opening' and
            type(operation) is str and re.fullmatch('[0-9a-f]{64}', operation),
            'emergency fence requires an inventory marker')
    stage = ROOT / ('inventory-' + operation)
    protected(stage, directory=True)
    manifest = read_protected(stage / 'inventory-manifest.json')
    require(type(manifest) is dict and canonical(manifest) == operation and
            marker.get('candidate_sha') == manifest.get('deployed_sha') and
            marker.get('pre_change_sha') == manifest.get('deployed_sha') and
            marker.get('target_schema') == manifest.get('schema_revision'),
            'emergency inventory marker identity mismatch')
    inventory_stage_plan(manifest, stage)
    require(protected(APP / '.deployed-commit').read_text().strip() == manifest.get('deployed_sha'),
            'emergency inventory release changed')
    source = inventory_validate_source(manifest, stage)
    NGINX = maintenance_image(source)
    STATE_FILE = stage / 'runtime-state.json'
    state = read_protected(STATE_FILE)
    require(stat.S_IMODE(STATE_FILE.stat().st_mode) == 0o600 and type(state) is dict and
            type(state.get('containers')) is list and state['containers'],
            'emergency inventory snapshot unavailable')
    saved = {}
    for entry in state['containers']:
        require(type(entry) is dict and type(entry.get('id')) is str and
                re.fullmatch('[0-9a-f]{64}', entry['id']) and entry['id'] not in saved and
                type(entry.get('image')) is str and re.fullmatch('sha256:[0-9a-f]{64}', entry['image']) and
                type(entry.get('service')) is str, 'emergency inventory snapshot invalid')
        saved[entry['id']] = entry
    db = state.get('db')
    require(db in saved and saved[db]['service'] == 'db' and
            sum(entry['service'] == 'db' for entry in saved.values()) == 1,
            'emergency inventory database identity invalid')
    rows = inventory()
    extras = [row for row in rows if row.get('Id') not in saved]
    require(len(extras) <= 1 and len(rows) == len(saved) + len(extras),
            'emergency inventory cohort changed')
    apps = [entry for entry in saved.values() if entry['service'] == 'app' and entry.get('running') is True]
    if extras:
        require(len(apps) == 1, 'emergency opening image unavailable')
        extra = extras[0]
        config = extra.get('Config', {})
        labels = config.get('Labels', {})
        phase = labels.get('alphatrade.inventory.phase')
        expected_command = ['/code/scripts/initialize_inventory_ledger.py', '--' + str(phase),
                            '--plan-file', '/run/approved-inventory-opening.json',
                            '--expected-plan-hash', manifest['opening_plan_sha256']]
        if phase == 'apply':
            expected_command.append('--writer-drain-confirmed')
        require(phase in {'apply', 'reconcile'} and
                labels.get('com.docker.compose.project') == PROJECT and
                labels.get('com.docker.compose.service') == 'migrate' and
                labels.get('alphatrade.inventory.operation') == operation and
                extra.get('Image') == apps[0]['image'] and
                extra.get('HostConfig', {}).get('NetworkMode') == 'container:' + db and
                config.get('Entrypoint') == ['/usr/local/bin/python'] and
                config.get('Cmd') == expected_command,
                'unrecognized emergency inventory opening container')
    seen = set()
    for row in rows:
        identifier = row.get('Id')
        if identifier not in saved:
            continue  # Validated, operation-owned opening container is stopped by refence().
        require(identifier in saved and identifier not in seen and
                row.get('Image') == saved[identifier]['image'] and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.service') == saved[identifier]['service'],
                'emergency inventory container identity changed')
        seen.add(identifier)
    require(read_protected(PENDING_MARKER) == marker, 'emergency inventory marker changed')
    if not refence():
        # Keep both locks while an operator investigates an incomplete fence.
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        hold_maintenance()
        raise ValueError('emergency inventory fence incomplete; operator review required')
    require(read_protected(PENDING_MARKER) == marker, 'emergency inventory marker changed')
    return {'status': 'refence_completed', 'operation_sha256': operation,
            'limitation': 'The pending marker remains; continuation must revalidate the live fence.'}

def inventory_checkpoint(stage, operation_sha256, phase, evidence):
    """Persist immutable, operation-bound progress; never infer a live fence from it."""
    protected(stage, directory=True)
    require(stat.S_IMODE(stage.stat().st_mode) == 0o700, 'inventory stage must be mode 0700')
    require(type(operation_sha256) is str and re.fullmatch('[0-9a-f]{64}', operation_sha256),
            'invalid inventory operation identity')
    require(phase in INVENTORY_CHECKPOINT_PHASES and type(evidence) is dict,
            'invalid inventory checkpoint')
    require(len(json.dumps(evidence, sort_keys=True, allow_nan=False).encode()) <= 8192,
            'inventory checkpoint evidence too large')
    index = INVENTORY_CHECKPOINT_PHASES.index(phase)
    for prior in INVENTORY_CHECKPOINT_PHASES[:index]:
        path = stage / ('inventory-' + prior + '.json')
        record = read_protected(path)
        require(stat.S_IMODE(path.stat().st_mode) == 0o600 and
                type(record) is dict and set(record) == {'operation_sha256', 'phase', 'evidence'} and
                record['operation_sha256'] == operation_sha256 and record['phase'] == prior and
                type(record['evidence']) is dict, 'inventory checkpoint chain mismatch')
    path = stage / ('inventory-' + phase + '.json')
    record = {'operation_sha256': operation_sha256, 'phase': phase, 'evidence': evidence}
    if path.exists() or path.is_symlink():
        require(read_protected(path) == record and stat.S_IMODE(path.stat().st_mode) == 0o600,
                'inventory checkpoint conflicts with prior evidence')
    else:
        require(not any((stage / ('inventory-' + later + '.json')).exists() or
                        (stage / ('inventory-' + later + '.json')).is_symlink()
                        for later in INVENTORY_CHECKPOINT_PHASES[index + 1:]),
                'inventory checkpoint chain has a gap')
        write_private_file_once(path, (json.dumps(record, sort_keys=True, separators=(',', ':')) + '\n').encode())
    return record

def assert_inventory_fence(manifest, stage, db):
    """Re-observe the live inventory fence; checkpoint files are not authority."""
    require(type(manifest) is dict and STATE_FILE == stage / 'runtime-state.json',
            'inventory fence state is not bound to the operation stage')
    protected(stage, directory=True)
    require(stat.S_IMODE(stage.stat().st_mode) == 0o700, 'inventory stage must be mode 0700')
    state = runtime_state()
    require(type(state) is dict and state.get('db') == db and
            type(db) is str and re.fullmatch('[0-9a-f]{64}', db),
            'inventory fence database container mismatch')
    assert_inventory_restart_policies(state)
    marker = read_protected(PENDING_MARKER)
    require(type(marker) is dict and marker.get('status') == 'activation_in_progress' and
            marker.get('operation_kind') == 'inventory_opening' and
            marker.get('plan_sha256') == canonical(manifest) and
            marker.get('candidate_sha') == manifest.get('deployed_sha') and
            marker.get('target_schema') == manifest.get('schema_revision'),
            'inventory fence marker mismatch')
    jobs = state.get('host_units')
    allowed = {'alphatrade-' + job + suffix for job in HOST_JOBS for suffix in ('.service', '.timer')}
    require(type(jobs) is dict and jobs and set(jobs) <= allowed,
            'inventory host-job fence state missing')
    require(set(observe_host_jobs()) == set(jobs), 'inventory host-job scope changed')
    for name in sorted(jobs):
        require(run('systemctl', 'show', name, '--property=LoadState', '--value') == 'masked' and
                run('systemctl', 'show', name, '--property=ActiveState', '--value') in {'inactive', 'failed'},
                'inventory host-job fence lost')
    verify_503()
    collect_fence()
    verify_mirror_disabled()
    require(sql(db, 'SHOW listen_addresses') == 'localhost' and
            sql(db, 'SELECT current_database()') == manifest.get('database') and
            sql(db, 'SELECT version_num FROM alembic_version') == manifest.get('schema_revision') and
            sql(db, 'SELECT system_identifier::text FROM pg_catalog.pg_control_system()') == manifest.get('system_identifier'),
            'inventory fenced database identity mismatch')
    collect_fence()
    verify_503()
    require(read_protected(PENDING_MARKER) == marker, 'inventory fence marker changed')
    return {'status': 'fenced', 'database_container': db, 'operation_sha256': canonical(manifest)}

def assert_inventory_restart_policies(state):
    """Require the entire original cohort, including DB, not to auto-restart."""
    saved = state.get('containers') if type(state) is dict else None
    require(type(saved) is list and saved and all(type(row) is dict and type(row.get('id')) is str
                                                    for row in saved),
            'inventory restart snapshot unavailable')
    expected = {row['id'] for row in saved}
    require(len(expected) == len(saved), 'inventory restart snapshot ambiguous')
    observed = inventory()
    require(len(observed) == len(expected) and {row.get('Id') for row in observed} == expected,
            'inventory restart cohort changed')
    for row in observed:
        policy = row.get('HostConfig', {}).get('RestartPolicy')
        require(type(policy) is dict and policy.get('Name') in {'', 'no'} and
                type(policy.get('MaximumRetryCount')) is int and policy['MaximumRetryCount'] == 0,
                'inventory restart fence lost')

def inventory_run_opening(manifest, stage, db, phase):
    """Run only the pinned opening/reconciliation CLI inside the fenced DB namespace."""
    from urllib.parse import urlsplit, urlunsplit
    require(phase in {'apply', 'reconcile'}, 'invalid inventory opening phase')
    assert_inventory_fence(manifest, stage, db)
    state = runtime_state()
    apps = [row for row in state.get('containers', [])
            if row.get('service') == 'app' and row.get('running') is True]
    require(len(apps) == 1, 'original inventory application image unavailable')
    app = apps[0]
    require(type(app.get('id')) is str and re.fullmatch('[0-9a-f]{64}', app['id']) and
            type(app.get('image')) is str and re.fullmatch('sha256:[0-9a-f]{64}', app['image']) and
            run('docker', 'inspect', '--format', '{{.Image}}', app['id']) == app['image'],
            'original inventory application image changed')
    raw_environment = json.loads(run('docker', 'inspect', '--format', '{{json .Config.Env}}', app['id']))
    require(type(raw_environment) is list and all(type(entry) is str and '=' in entry for entry in raw_environment),
            'invalid inventory application environment')
    environment = {}
    for entry in raw_environment:
        name, value = entry.split('=', 1)
        require(re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', name) and name not in environment and
                '\n' not in value and '\r' not in value, 'invalid inventory environment entry')
        environment[name] = value
    require(not any(name.startswith('PYTHON') and name not in {'PYTHONPATH', 'PYTHON_VERSION', 'PYTHON_SHA256'}
                    for name in environment) and
            ('PYTHONPATH' not in environment or environment['PYTHONPATH'] == '/code') and
            not ({'PYTHONHOME', 'PYTHONUSERBASE', 'LD_PRELOAD', 'LD_LIBRARY_PATH'} & set(environment)),
            'unsafe inventory application environment')
    parts = urlsplit(environment.get('DATABASE_URL', ''))
    require(parts.scheme == 'postgresql+asyncpg' and parts.hostname == 'db' and
            parts.path == '/' + manifest['database'] and '@' in parts.netloc,
            'unexpected inventory database target')
    credentials = parts.netloc.rsplit('@', 1)[0]
    environment['DATABASE_URL'] = urlunsplit((parts.scheme, credentials + '@127.0.0.1:5432',
                                               parts.path, parts.query, parts.fragment))
    require(environment.get('RELEASE_SHA') == manifest['deployed_sha'], 'inventory image release mismatch')
    if phase == 'apply':
        require(sql(db, "SELECT COALESCE((SELECT value::text FROM system_settings WHERE key='enable_inventory'),'false')") == 'false',
                'inventory must remain disabled during opening')
    opening = inventory_stage_plan(manifest, stage)
    fields = {'format_version', 'database', 'schema_revision', 'system_identifier', 'products'}
    require(type(opening) is dict and fields <= set(opening) and
            opening.get('plan_hash') == manifest['opening_plan_sha256'] and
            canonical({key: opening[key] for key in fields}) == manifest['opening_plan_sha256'],
            'inventory opening plan changed')
    payload = json.dumps(opening, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    delivery = stage / ('.inventory-plan-' + str(os.getpid()) + '-' + str(time.time_ns()))
    env_path = stage / ('.inventory-env-' + str(os.getpid()) + '-' + str(time.time_ns()))
    try:
        descriptor = os.open(delivery, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, 'wb') as target:
            target.write(payload)
            target.flush()
            os.fsync(target.fileno())
            # The private stage is root-only; the read-only bind itself must be
            # readable by the unprivileged app-image user.
            os.fchmod(target.fileno(), 0o644)
        descriptor = os.open(env_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, 'w') as target:
            for name, value in sorted(environment.items()):
                target.write(name + '=' + value + '\n')
            target.flush()
            os.fsync(target.fileno())
        args = ['docker', 'run', '--rm', '--read-only', '--tmpfs', '/tmp', '--cap-drop=ALL',
                '--security-opt=no-new-privileges', '--network', 'container:' + db,
                '--env-file', str(env_path), '--mount', 'type=bind,source=' + str(delivery) +
                ',target=/run/approved-inventory-opening.json,readonly',
                '--label', 'com.docker.compose.project=' + PROJECT,
                '--label', 'com.docker.compose.service=migrate',
                '--label', 'alphatrade.inventory.operation=' + canonical(manifest),
                '--label', 'alphatrade.inventory.phase=' + phase,
                '--entrypoint', '/usr/local/bin/python', app['image'],
                '/code/scripts/initialize_inventory_ledger.py', '--' + phase,
                '--plan-file', '/run/approved-inventory-opening.json',
                '--expected-plan-hash', manifest['opening_plan_sha256']]
        if phase == 'apply':
            args.append('--writer-drain-confirmed')
        result = json.loads(run(*args))
    finally:
        delivery.unlink(missing_ok=True)
        env_path.unlink(missing_ok=True)
        sync_directory(stage)
    assert_inventory_fence(manifest, stage, db)
    require(type(result) is dict and result.get('plan_hash') == manifest['opening_plan_sha256'],
            'invalid inventory opening result')
    if phase == 'apply':
        require(result.get('status') == 'success' and result.get('mode') == 'applied' and
                result.get('activation') == 'not_performed' and
                all(type(result.get(key)) is int and result[key] >= 0 for key in
                    ('recorded', 'replayed', 'already_initialized')) and
                sum(result[key] for key in ('recorded', 'replayed', 'already_initialized')) == len(opening['products']),
                'incomplete inventory opening result')
    else:
        require(result.get('status') == 'reconciled' and result.get('writer_fence') == 'not_checked' and
                type(result.get('products')) is int and result['products'] == len(opening['products']),
                'incomplete inventory reconciliation result')
    return result

def inventory_enable(manifest, stage, db):
    """Enable once after a fresh fenced reconciliation; never infer safety from checkpoints."""
    operation = canonical(manifest)
    for phase in ('fenced', 'opened', 'reconciled'):
        path = stage / ('inventory-' + phase + '.json')
        record = read_protected(path)
        require(stat.S_IMODE(path.stat().st_mode) == 0o600 and type(record) is dict and
                set(record) == {'operation_sha256', 'phase', 'evidence'} and
                record['operation_sha256'] == operation and record['phase'] == phase and
                type(record['evidence']) is dict, 'inventory activation checkpoint mismatch')
    assert_inventory_fence(manifest, stage, db)
    reconciliation = inventory_run_opening(manifest, stage, db, 'reconcile')
    require(reconciliation.get('status') == 'reconciled' and
            reconciliation.get('plan_hash') == manifest['opening_plan_sha256'],
            'inventory reconciliation required before enable')
    assert_inventory_fence(manifest, stage, db)
    # Operation and plan hashes are validated hexadecimal identities; no user
    # text, credentials or recipient information is interpolated into SQL.
    plan_hash = manifest['opening_plan_sha256']
    require(re.fullmatch('[0-9a-f]{64}', operation) and type(plan_hash) is str and
            re.fullmatch('[0-9a-f]{64}', plan_hash), 'invalid inventory activation identity')
    request_id = 'inventory-activate-' + operation[:32]
    statement = """WITH previous AS MATERIALIZED (
      SELECT id, new_values FROM audit_events WHERE event_type='inventory_activation_enabled'
      AND request_id='%s'
    ), changed AS (
      UPDATE system_settings SET value='true'::json, updated_by=NULL, updated_at=clock_timestamp()
      WHERE key='enable_inventory' AND value::jsonb='false'::jsonb
      AND NOT EXISTS (SELECT 1 FROM previous) RETURNING key
    ), recorded AS (
      INSERT INTO audit_events(event_type,actor_id,target_type,target_id,previous_values,new_values,reason,request_id,user_agent)
      SELECT 'inventory_activation_enabled',NULL,'system_settings','enable_inventory',
             '{"enable_inventory":false}'::json,
             json_build_object('enable_inventory',true,'operation_sha256','%s','opening_plan_sha256','%s'),
             'Recovery-controlled inventory activation after fenced reconciliation', '%s', 'AlphaTrade inventory activation operator'
      FROM changed RETURNING id
    )
    SELECT json_build_object('changed',(SELECT count(*) FROM changed),
                             'recorded',(SELECT count(*) FROM recorded),
                             'previous',(SELECT count(*) FROM previous),
                             'valid_previous',(SELECT count(*) FROM previous
                                 WHERE new_values::jsonb->>'operation_sha256'='%s'
                                 AND new_values::jsonb->>'opening_plan_sha256'='%s'))::text
    """ % (request_id, operation, plan_hash, request_id, operation, plan_hash)
    result = json.loads(sql(db, statement))
    require(type(result) is dict and set(result) == {'changed', 'recorded', 'previous', 'valid_previous'} and
            all(type(result[key]) is int for key in result), 'invalid inventory enable result')
    require((result == {'changed': 1, 'recorded': 1, 'previous': 0, 'valid_previous': 0} or
             result == {'changed': 0, 'recorded': 0, 'previous': 1, 'valid_previous': 1}) and
            sql(db, "SELECT COALESCE((SELECT value::text FROM system_settings WHERE key='enable_inventory'),'false')") == 'true',
            'inventory enable conflict; operator review required')
    assert_inventory_fence(manifest, stage, db)
    return {'status': 'enabled', 'operation_sha256': operation, 'plan_hash': plan_hash,
            'replayed': result['changed'] == 0}

def inventory_open_and_enable(manifest, stage, db):
    """Continue under an independently established fence; never restore services."""
    operation = canonical(manifest)
    assert_inventory_fence(manifest, stage, db)
    opening = inventory_stage_plan(manifest, stage)
    require(type(opening) is dict and type(opening.get('products')) is list and
            opening.get('plan_hash') == manifest['opening_plan_sha256'], 'inventory opening plan unavailable')
    common = {'plan_sha256': manifest['opening_plan_sha256'], 'products': len(opening['products'])}
    inventory_checkpoint(stage, operation, 'fenced', {'database_container': db})
    enabled_checkpoint = stage / 'inventory-enabled.json'
    flag = sql(db, "SELECT COALESCE((SELECT value::text FROM system_settings WHERE key='enable_inventory'),'false')")
    require(flag in {'true', 'false'}, 'invalid inventory runtime setting')
    if flag == 'false':
        # A previously committed enable followed by a disable is a new
        # operational decision, not permission to silently enable it again.
        require(not enabled_checkpoint.exists() and not enabled_checkpoint.is_symlink(),
                'inventory was disabled after enable; operator review required')
        request_id = 'inventory-activate-' + operation[:32]
        count = sql(db, "SELECT count(*) FROM audit_events WHERE event_type='inventory_activation_enabled' "
                    "AND request_id='" + request_id + "'")
        require(count == '0', 'prior inventory enable requires operator review')
        inventory_run_opening(manifest, stage, db, 'apply')
        assert_inventory_fence(manifest, stage, db)
        inventory_checkpoint(stage, operation, 'opened', common)
        inventory_run_opening(manifest, stage, db, 'reconcile')
        assert_inventory_fence(manifest, stage, db)
        inventory_checkpoint(stage, operation, 'reconciled', common)
    else:
        # A crash after enable can be resumed only from the original complete
        # opening/reconciliation evidence and the matching durable audit.
        for phase in ('opened', 'reconciled'):
            path = stage / ('inventory-' + phase + '.json')
            require(path.exists() and not path.is_symlink(), 'inventory resume checkpoint missing')
            inventory_checkpoint(stage, operation, phase, common)
    result = inventory_enable(manifest, stage, db)
    assert_inventory_fence(manifest, stage, db)
    inventory_checkpoint(stage, operation, 'enabled', common)
    return result

def inventory_host_profile():
    os_release = {}
    for line in protected(Path('/etc/os-release')).read_text().splitlines():
        if line.startswith(('ID=', 'VERSION_ID=')):
            values = shlex.split(line, comments=False)
            require(len(values) == 1 and '=' in values[0], 'invalid host OS identity')
            key, value = values[0].split('=', 1)
            os_release[key] = value
    systemd_version = run('systemd', '--version').splitlines()[0]
    docker_version = run('docker', 'version', '--format', '{{.Server.Version}}|{{.Server.APIVersion}}').split('|')
    docker_info = run('docker', 'info', '--format', '{{.Driver}}|{{.CgroupDriver}}|{{.CgroupVersion}}').split('|')
    require(set(os_release) == {'ID', 'VERSION_ID'} and len(docker_version) == 2 and
            len(docker_info) == 3, 'incomplete host runtime identity')
    profile = {
        'os_id': os_release['ID'],
        'os_version_id': os_release['VERSION_ID'],
        'kernel_release': os.uname().release,
        'architecture': os.uname().machine,
        'systemd_version': systemd_version,
        'docker_engine_version': docker_version[0],
        'docker_api_version': docker_version[1],
        'docker_storage_driver': docker_info[0],
        'docker_cgroup_driver': docker_info[1],
        'docker_cgroup_version': docker_info[2],
        'docker_compose_version': run('docker', 'compose', 'version', '--short'),
        'supervisor_unit_sha256': inventory_file_sha256(INVENTORY_SUPERVISOR_TEMPLATE),
    }
    require(all(type(value) is str and value and len(value) <= 256 for value in profile.values()),
            'invalid host runtime identity')
    return profile

def inventory_file_sha256(path, *, max_bytes=64 * 1024 * 1024):
    protected(path)
    info = path.stat()
    require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= max_bytes,
            'invalid inventory qualification artifact')
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def inventory_tool_identities():
    paths = {
        'operator': OPERATOR,
        'release_plan': TOOL,
        'writer_fence': COLLECTOR,
        'supervisor_template': INVENTORY_SUPERVISOR_TEMPLATE,
        'inventory_opening': INVENTORY_OPENING_TOOL,
    }
    return {name: inventory_file_sha256(path) for name, path in paths.items()}

def inventory_private_json(path, *, max_bytes):
    protected(path)
    require(stat.S_IMODE(path.stat().st_mode) == 0o600,
            'inventory qualification record must be mode 0600')
    return read_protected(path, max_bytes=max_bytes)

def inventory_qualification_time(value, label):
    require(type(value) is str, label + ' timestamp is missing')
    try:
        parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
        require(parsed.utcoffset() is not None, label + ' timestamp must include timezone')
        return parsed.astimezone(timezone.utc)
    except (ValueError, OverflowError) as exc:
        raise ValueError(label + ' timestamp is invalid') from exc

def inventory_require_qualification(manifest, stage, *, resume=False):
    """Verify exact, root-protected rehearsals and an independent review before fencing."""
    operation = canonical(manifest)
    require(stage == ROOT / ('inventory-' + operation), 'inventory qualification stage mismatch')
    inventory_stage_plan(manifest, stage)
    require_inventory_supervisor('resume' if resume else 'start')

    directory = stage / 'qualification'
    artifacts = directory / 'artifacts'
    require(not directory.is_symlink() and directory.is_dir() and
            not artifacts.is_symlink() and artifacts.is_dir(),
            'inventory qualification evidence unavailable')
    protected(directory, directory=True)
    protected(artifacts, directory=True)
    require(stat.S_IMODE(directory.stat().st_mode) == 0o700 and
            stat.S_IMODE(artifacts.stat().st_mode) == 0o700,
            'inventory qualification directories must be mode 0700')
    report_path = directory / 'report.json'
    review_path = directory / 'review.json'
    require(not report_path.is_symlink() and report_path.is_file() and
            not review_path.is_symlink() and review_path.is_file(),
            'inventory qualification report or review unavailable')
    report = inventory_private_json(report_path, max_bytes=262144)
    report_fields = {
        'schemaVersion', 'status', 'operationSha256', 'openingPlanSha256', 'deployedSha',
        'fallbackSha', 'schemaRevision', 'database', 'systemIdentifier', 'recoveryPointId',
        'recoveryPointSha256', 'recoveryArchiveSha256', 'hostProfile', 'toolSha256',
        'executorId', 'completedAt', 'scenarios',
    }
    require(type(report) is dict and set(report) == report_fields and
            report.get('schemaVersion') == 1 and report.get('status') == 'passed' and
            report.get('operationSha256') == operation and
            report.get('openingPlanSha256') == manifest.get('opening_plan_sha256') and
            report.get('deployedSha') == manifest.get('deployed_sha') and
            report.get('fallbackSha') == manifest.get('fallback_sha') and
            report.get('schemaRevision') == manifest.get('schema_revision') and
            report.get('database') == manifest.get('database') and
            report.get('systemIdentifier') == manifest.get('system_identifier') and
            report.get('recoveryPointId') == manifest.get('recovery_point_id'),
            'inventory qualification report identity mismatch')
    executor = report.get('executorId')
    require(type(executor) is str and executor.strip() == executor and 1 <= len(executor) <= 254,
            'inventory qualification executor identity missing')
    completed = inventory_qualification_time(report.get('completedAt'), 'inventory qualification')
    now = datetime.now(timezone.utc)
    age = (now - completed).total_seconds()
    require(-60 <= age <= INVENTORY_QUALIFICATION_MAX_AGE_SECONDS,
            'inventory qualification is stale or future-dated')
    require(report.get('toolSha256') == inventory_tool_identities() and
            report.get('hostProfile') == inventory_host_profile(),
            'inventory qualification host or tool identity changed')

    recovery_path, recovery_point = inventory_recovery_point(manifest, now=completed)
    require(report.get('recoveryPointSha256') == inventory_file_sha256(recovery_path, max_bytes=262144),
            'inventory qualification Recovery Point changed')
    require(report.get('recoveryArchiveSha256') == recovery_point['database'].get('checksum'),
            'inventory qualification recovery archive changed')
    if not resume:
        fresh_recovery_point(recovery_point)

    scenarios = report.get('scenarios')
    require(type(scenarios) is list and len(scenarios) == len(INVENTORY_QUALIFICATION_SCENARIOS),
            'inventory qualification scenario set incomplete')
    for scenario, expected_id in zip(scenarios, INVENTORY_QUALIFICATION_SCENARIOS, strict=True):
        require(type(scenario) is dict and set(scenario) ==
                {'id', 'status', 'exitCode', 'artifactSha256'} and
                scenario.get('id') == expected_id and scenario.get('status') == 'passed' and
                type(scenario.get('exitCode')) is int and scenario['exitCode'] == 0 and
                type(scenario.get('artifactSha256')) is str and
                re.fullmatch('[0-9a-f]{64}', scenario['artifactSha256']) is not None,
                'inventory qualification scenario failed or is malformed')
        artifact = artifacts / (scenario['artifactSha256'] + '.log')
        require(stat.S_IMODE(protected(artifact).stat().st_mode) == 0o600 and
                inventory_file_sha256(artifact) == scenario['artifactSha256'],
                'inventory qualification scenario artifact missing or changed')

    report_sha256 = inventory_file_sha256(report_path, max_bytes=262144)
    review = inventory_private_json(review_path, max_bytes=16384)
    require(type(review) is dict and set(review) == {
                'schemaVersion', 'status', 'operationSha256', 'reportSha256', 'executorId',
                'reviewerId', 'reviewedAt'
            } and review.get('schemaVersion') == 1 and review.get('status') == 'approved' and
            review.get('operationSha256') == operation and review.get('reportSha256') == report_sha256 and
            review.get('executorId') == executor and type(review.get('reviewerId')) is str and
            review['reviewerId'].strip() == review['reviewerId'] and
            1 <= len(review['reviewerId']) <= 254 and review['reviewerId'] != executor,
            'inventory qualification lacks a separate matching reviewer')
    reviewed = inventory_qualification_time(review.get('reviewedAt'), 'inventory qualification review')
    review_age = (now - reviewed).total_seconds()
    require(completed <= reviewed and -60 <= review_age <= INVENTORY_QUALIFICATION_MAX_AGE_SECONDS,
            'inventory qualification review is stale or out of order')

    qualification_record = {
        'schemaVersion': 1,
        'operationSha256': operation,
        'reportSha256': report_sha256,
        'reviewSha256': inventory_file_sha256(review_path, max_bytes=16384),
    }
    record_path = stage / 'inventory-qualification-verified.json'
    if record_path.exists() or record_path.is_symlink():
        record = inventory_private_json(record_path, max_bytes=16384)
        require(record == qualification_record, 'inventory qualification conflicts with prior validation')
    else:
        require(not resume, 'inventory resume qualification receipt missing')
        write_private_file_once(record_path,
            (json.dumps(qualification_record, sort_keys=True, separators=(',', ':')) + '\n').encode())
    return qualification_record

def inventory_fence_and_open(manifest, stage, operator_lock, deployment_lock, *, resume=False):
    """Fence and open under both locks; deliberately leave restoration to the caller."""
    global NGINX, STATE_FILE
    for handle, path in ((operator_lock, ROOT / 'operator.lock'), (deployment_lock, LOCK)):
        protected(path)
        observed = os.fstat(handle.fileno())
        expected = path.stat()
        require(stat.S_ISREG(observed.st_mode) and (observed.st_dev, observed.st_ino) ==
                (expected.st_dev, expected.st_ino), 'inventory lock identity mismatch')
        # Reacquire on the same open file descriptions and retain the handles.
        # This fails if another operator holds either lock.
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    inventory_stage_plan(manifest, stage)
    operation = canonical(manifest)
    require(stage == ROOT / ('inventory-' + operation), 'inventory operation stage mismatch')
    inventory_require_qualification(manifest, stage, resume=resume)
    sha = manifest.get('deployed_sha')
    require(type(sha) is str and re.fullmatch('[0-9a-f]{40}', sha), 'invalid inventory release identity')
    source = inventory_validate_source(manifest, stage)
    NGINX = maintenance_image(source)
    STATE_FILE = stage / 'runtime-state.json'
    if resume:
        try:
            recovered = inventory_emergency_refence()
            require(recovered.get('status') == 'refence_completed',
                    'inventory resume could not establish maintenance')
            observation = inventory_resume_observation(manifest, stage, allow_offline=True)
            if observation.get('status') == 'offline_database_recovery_required':
                inventory_recover_offline_database(manifest, stage, observation['database_container'])
                observation = inventory_resume_observation(manifest, stage, allow_offline=True)
            require(observation.get('status') == 'refencing_required', 'inventory resume observation invalid')
        except BaseException:
            signal.signal(signal.SIGINT, signal.SIG_IGN)
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            refence()
            hold_maintenance()
            raise
    else:
        observed = inventory_preflight()
        require(observed.get('operation_sha256') == operation and observed.get('status') == 'preflight_incomplete',
                'inventory preflight no longer matches staged operation')
        require(not STATE_FILE.exists() and not STATE_FILE.is_symlink(),
                'inventory operation already has runtime state')
    preflight_listener()
    plan = {'approved_candidate_sha': sha, 'pre_change_sha': sha,
            'pre_schema': manifest['schema_revision'], 'target_schema': manifest['schema_revision']}
    result = {'plan_sha256': operation}
    try:
        db = fence(plan, stage, result, resume=resume, operation_kind='inventory_opening')
        assert_inventory_fence(manifest, stage, db)
        return inventory_open_and_enable(manifest, stage, db)
    except BaseException:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        refence()
        hold_maintenance()
        raise

def inventory_run_supervised(phase, operator_lock, deployment_lock):
    """Run one staged inventory operation inside its reviewed systemd unit."""
    require_inventory_supervisor(phase)
    if phase == 'start':
        manifest = read_protected(ROOT / 'input/inventory-activation.json')
        operation = canonical(manifest)
        stage = ROOT / ('inventory-' + operation)
    else:
        marker = read_protected(PENDING_MARKER)
        operation = marker.get('plan_sha256') if type(marker) is dict else None
        require(type(operation) is str and re.fullmatch('[0-9a-f]{64}', operation),
                'supervised inventory resume marker invalid')
        stage = ROOT / ('inventory-' + operation)
        manifest = read_protected(stage / 'inventory-manifest.json')
        require(type(manifest) is dict and canonical(manifest) == operation,
                'supervised inventory resume manifest mismatch')
    result = inventory_fence_and_open(manifest, stage, operator_lock, deployment_lock,
                                      resume=phase == 'resume')
    require(type(result) is dict and result.get('status') == 'enabled' and
            result.get('operation_sha256') == operation, 'supervised inventory enable incomplete')
    state = runtime_state()
    db = state.get('db') if type(state) is dict else None
    require(type(db) is str and re.fullmatch('[0-9a-f]{64}', db),
            'supervised inventory database identity unavailable')
    result = inventory_restore(manifest, stage, db)
    qualification = read_protected(stage / 'inventory-qualification-verified.json', max_bytes=16384)
    result['qualification_report_sha256'] = qualification.get('reportSha256')
    return result

def inventory_restore_plan(state, observed):
    """Validate the exact original container set and derive a bounded start order."""
    require(type(state) is dict and type(state.get('containers')) is list and
            type(observed) is list, 'invalid inventory restoration state')
    prior = state['containers']
    require(prior and all(type(row) is dict for row in prior) and
            all(type(row.get('id')) is str and re.fullmatch('[0-9a-f]{64}', row['id']) and
                type(row.get('service')) is str and type(row.get('running')) is bool and
                type(row.get('image')) is str and re.fullmatch('sha256:[0-9a-f]{64}', row['image']) and
                type(row.get('restart_policy')) is dict for row in prior),
            'invalid saved inventory container identity')
    expected = {row['id']: row for row in prior}
    require(len(expected) == len(prior) and type(state.get('db')) is str and state['db'] in expected,
            'invalid saved inventory database identity')
    require(len(observed) == len(expected), 'inventory container set changed during fence')
    current = {}
    for row in observed:
        require(type(row) is dict and row.get('Id') in expected and row['Id'] not in current,
                'inventory container identity changed during fence')
        saved = expected[row['Id']]
        require(row.get('Image') == saved['image'] and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.project') == PROJECT and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.service') == saved['service'] and
                type(row.get('State', {}).get('Running')) is bool and
                row['State']['Running'] is (row['Id'] == state['db']),
                'inventory container changed or writer is running')
        policy = saved['restart_policy']
        require(set(policy) == {'Name', 'MaximumRetryCount'} and
                policy['Name'] in {'', 'no', 'always', 'unless-stopped', 'on-failure'} and
                type(policy['MaximumRetryCount']) is int and policy['MaximumRetryCount'] >= 0 and
                (policy['Name'] == 'on-failure' or policy['MaximumRetryCount'] == 0),
                'invalid saved inventory restart policy')
        current[row['Id']] = row
    require(expected[state['db']]['service'] == 'db' and expected[state['db']]['running'] is True,
            'original inventory database was not running')
    order = ('rustfs', 'loki', 'auth-service', 'app', 'worker', 'worker-media',
             'worker-maintenance', 'vector', 'grafana', 'health-monitor', 'certbot', 'nginx')
    required = {'rustfs', 'auth-service', 'app', 'worker', 'worker-media', 'worker-maintenance', 'nginx'}
    running = [row for row in prior if row['running'] and row['service'] != 'db']
    require(all(row['service'] in order for row in running), 'unreviewed running inventory service')
    require(len({row['service'] for row in running}) == len(running) and
            required <= {row['service'] for row in running}, 'original inventory service cohort incomplete or ambiguous')
    return [next(row for row in running if row['service'] == service)
            for service in order if any(row['service'] == service for row in running)]

def inventory_wait_core(db, started_at, planned):
    """Require the original core images, healthy services and fresh worker heartbeats."""
    required = {'rustfs', 'auth-service', 'app', 'worker', 'worker-media', 'worker-maintenance'}
    expected = {row['service']: row for row in planned if row['service'] in required}
    require(set(expected) == required and type(started_at) is int and started_at > 0,
            'inventory core service cohort invalid')
    previous = None
    for attempt in range(60):
        rows = {row['Id']: row for row in inventory()}
        current = [rows.get(expected[name]['id']) for name in sorted(required)]
        stable = all(row is not None and row.get('State', {}).get('Running') is True and
                     row.get('Image') == expected[name]['image'] and
                     type(row.get('RestartCount')) is int and row['RestartCount'] >= 0
                     for name, row in zip(sorted(required), current))
        healthy = stable and all(rows[expected[name]['id']]['State'].get('Health', {}).get('Status') == 'healthy'
                                 for name in ('rustfs', 'auth-service', 'app'))
        restarts = tuple(row.get('RestartCount') for row in current if row is not None) if stable else None
        heartbeats = sql(db, "SELECT count(DISTINCT worker_group) FROM worker_heartbeats "
                         "WHERE worker_group IN ('notification','media','maintenance') "
                         'AND heartbeat_at >= to_timestamp(' + str(started_at) + ')')
        if healthy and heartbeats == '3' and restarts is not None and restarts == previous:
            return
        previous = restarts if healthy and heartbeats == '3' else None
        if attempt < 59:
            time.sleep(2)
    raise ValueError('inventory core services or worker heartbeats not healthy')

def inventory_restore_restart_policies(state):
    """Restore policies only after health checks, with the database last."""
    entries = state.get('containers') if type(state) is dict else None
    require(type(entries) is list and entries and
            sum(row.get('service') == 'db' for row in entries if type(row) is dict) == 1,
            'inventory restart restoration snapshot invalid')
    def priority(row):
        return (2 if row['service'] == 'db' else 1 if row['service'] == 'rustfs' else 0, row['id'])
    require(all(type(row) is dict and type(row.get('id')) is str and
                re.fullmatch('[0-9a-f]{64}', row['id']) and type(row.get('service')) is str and
                type(row.get('restart_policy')) is dict for row in entries),
            'inventory restart restoration identity invalid')
    require(len({row['id'] for row in entries}) == len(entries),
            'inventory restart restoration identities are ambiguous')
    # Validate the entire saved policy set before changing any container.
    for prior in entries:
        policy = prior['restart_policy']
        require(set(policy) == {'Name', 'MaximumRetryCount'} and
                policy['Name'] in {'', 'no', 'always', 'unless-stopped', 'on-failure'} and
                type(policy['MaximumRetryCount']) is int and policy['MaximumRetryCount'] >= 0 and
                (policy['Name'] == 'on-failure' or policy['MaximumRetryCount'] == 0),
                'inventory restart restoration policy invalid')
    for prior in sorted(entries, key=priority):
        policy = prior['restart_policy']
        name = policy['Name'] or 'no'
        if name == 'on-failure' and policy['MaximumRetryCount']:
            name += ':' + str(policy['MaximumRetryCount'])
        run('docker', 'update', '--restart=' + name, prior['id'])

def inventory_verify_restored_policies(state):
    """Observe the exact original container cohort and restored runtime policy."""
    entries = state.get('containers') if type(state) is dict else None
    require(type(entries) is list and entries and
            all(type(row) is dict and type(row.get('id')) is str and
                type(row.get('service')) is str and type(row.get('image')) is str and
                type(row.get('running')) is bool and type(row.get('restart_policy')) is dict
                for row in entries), 'inventory restored policy snapshot invalid')
    saved = {row['id']: row for row in entries}
    require(len(saved) == len(entries), 'inventory restored policy identities are ambiguous')
    observed = inventory()
    require(len(observed) == len(saved) and {row.get('Id') for row in observed} == set(saved),
            'inventory restored policy cohort changed')
    for row in observed:
        prior = saved[row['Id']]
        policy = row.get('HostConfig', {}).get('RestartPolicy')
        original = prior['restart_policy']
        require(row.get('Image') == prior['image'] and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.project') == PROJECT and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.service') == prior['service'] and
                row.get('State', {}).get('Running') is prior['running'] and
                type(policy) is dict and set(policy) == {'Name', 'MaximumRetryCount'} and
                set(original) == {'Name', 'MaximumRetryCount'} and
                (policy.get('Name') or 'no') == (original.get('Name') or 'no') and
                type(policy.get('MaximumRetryCount')) is int and
                policy['MaximumRetryCount'] == original.get('MaximumRetryCount'),
                'inventory restored container state or policy changed')

def inventory_restore(manifest, stage, db):
    """Restore only the recorded cohort after reconciled enable; failures re-fence."""
    operation = canonical(manifest)
    assert_inventory_fence(manifest, stage, db)
    opening = inventory_stage_plan(manifest, stage)
    require(type(opening) is dict and type(opening.get('products')) is list and
            opening.get('plan_hash') == manifest['opening_plan_sha256'], 'inventory opening plan unavailable')
    common = {'plan_sha256': manifest['opening_plan_sha256'], 'products': len(opening['products'])}
    enabled = stage / 'inventory-enabled.json'
    require(enabled.exists() and not enabled.is_symlink(), 'inventory enable checkpoint missing')
    inventory_checkpoint(stage, operation, 'enabled', common)
    require(sql(db, "SELECT COALESCE((SELECT value::text FROM system_settings WHERE key='enable_inventory'),'false')") == 'true',
            'inventory must be enabled before restoration')
    require(inventory_enable(manifest, stage, db).get('replayed') is True,
            'inventory enable receipt unavailable for restoration')
    assert_inventory_fence(manifest, stage, db)
    state = runtime_state()
    for name, prior in state.get('host_units', {}).items():
        if name.startswith(('alphatrade-neon-mirror.', 'alphatrade-neon-publisher-refresh.')):
            require(prior.get('active') not in {'active', 'activating', 'reloading'},
                    'previously active Neon job needs separate restoration review')
    planned = inventory_restore_plan(state, inventory())
    app = next(row for row in planned if row['service'] == 'app')
    environment = json.loads(run('docker', 'inspect', '--format', '{{json .Config.Env}}', app['id']))
    domains = [value.split('=', 1)[1] for value in environment
               if type(value) is str and value.startswith('BASE_DOMAIN=')]
    require(len(domains) == 1 and re.fullmatch('[A-Za-z0-9.-]{1,253}', domains[0]) and
            not domains[0].startswith('.') and not domains[0].endswith('.'),
            'inventory public domain unavailable')
    original_marker = read_protected(PENDING_MARKER)
    inventory_checkpoint(stage, operation, 'restoring', common)
    try:
        restore_listener(db)
        # Round up so a heartbeat from just before restoration cannot satisfy
        # the new-worker check merely because it shared the same second.
        started_at = int(time.time()) + 1
        for row in planned:
            if row['service'] != 'nginx':
                run('docker', 'start', row['id'])
        inventory_wait_core(db, started_at, planned)
        require(sql(db, "SELECT count(*) FROM products WHERE NOT inventory_initialized") == '0' and
                sql(db, "SELECT value::text FROM system_settings WHERE key='enable_inventory'") == 'true',
                'inventory readiness changed during restoration')
        run('docker', 'stop', MAINTENANCE)
        nginx = next(row for row in planned if row['service'] == 'nginx')
        run('docker', 'start', nginx['id'])
        wait_public_release(manifest['deployed_sha'], domains[0])
        api_host = 'api.' + domains[0]
        jwks = json.loads(run('curl', '--fail', '--max-time', '5', '--silent', '-H', 'Host: ' + api_host,
                              '-H', 'X-Forwarded-Proto: https', INGRESS + '/api/auth/jwks'))
        require(type(jwks) is dict and type(jwks.get('keys')) is list and jwks['keys'],
                'inventory auth verification failed')
        status = run('curl', '--max-time', '5', '--silent', '--output', '/dev/null', '--write-out', '%{http_code}',
                     '-H', 'Host: ' + api_host, '-H', 'X-Forwarded-Proto: https', INGRESS + '/api/v1/admin/orders')
        require(status == '401', 'inventory unauthenticated access verification failed')
        restore_host_jobs()
        verify_inventory_restored_host_jobs()
        inventory_wait_core(db, started_at, planned)
        wait_public_release(manifest['deployed_sha'], domains[0])
        # Keep DB/RustFS restart disabled until service checks and host-job
        # restoration complete. This checkpoint is not completion or a boot guard.
        inventory_checkpoint(stage, operation, 'verified', common)
        inventory_restore_restart_policies(state)
        inventory_verify_restored_policies(state)
        verify_inventory_restored_host_jobs()
        inventory_wait_core(db, started_at, planned)
        wait_public_release(manifest['deployed_sha'], domains[0])
        inventory_checkpoint(stage, operation, 'restored', common)
        plan = {'approved_candidate_sha': manifest['deployed_sha'], 'target_schema': manifest['schema_revision']}
        clear_pending_activation_marker(plan, {'plan_sha256': operation}, operation_kind='inventory_opening')
        return {'status': 'restored', 'operation_sha256': operation, 'release_sha': manifest['deployed_sha'],
                'scope': 'public readiness, auth boundary and worker heartbeats; authenticated workflows not exercised'}
    except BaseException:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        # If marker removal succeeded but its durable completion failed, put
        # back the exact protected marker before re-fencing. Never replace a
        # marker belonging to another operation.
        try:
            if not PENDING_MARKER.exists() and not PENDING_MARKER.is_symlink():
                write_private_file_once(PENDING_MARKER,
                    (json.dumps(original_marker, sort_keys=True) + '\n').encode())
        except (OSError, ValueError):
            print('Inventory marker recovery failed; shared lock must remain held.', file=sys.stderr)
        refence()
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

def create_pending_activation_marker(plan, result, resume=False, *, operation_kind='schema_migration'):
    protected(ROOT, directory=True)
    require(operation_kind in {'schema_migration', 'inventory_opening'}, 'invalid activation kind')
    if resume:
        marker = read_protected(PENDING_MARKER)
        require(marker.get('status') == 'activation_in_progress' and
                marker.get('operation_kind', 'schema_migration') == operation_kind and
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
    if operation_kind == 'inventory_opening':
        record['operation_kind'] = operation_kind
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
    require(marker.get('operation_kind', 'schema_migration') == 'schema_migration',
            'inventory activation must use its own resume procedure')
    target_matches = marker.get('target_schema') == plan['target_schema']
    if plan.get('version') == 4:
        require(marker.get('target_schema') in {'069_staff_low_stock_alerts', plan['target_schema']},
                '074 continuation has an unexpected original schema')
        verify_074_resume_origin(plan, result, stage, marker)
        target_matches = True
    if plan.get('version') in (7, 8):
        require(marker.get('candidate_sha') == plan['approved_candidate_sha'],
                '079 continuation must retain the original candidate')
    if plan.get('version') in (5, 7, 8):
        require(marker.get('target_schema') == plan['target_schema'],
                'candidate continuation target schema mismatch')
        target_matches = True
    profile_pre_change_sha = plan['pre_change_sha']
    require(marker.get('status') == 'activation_in_progress' and
            marker.get('pre_change_sha') == profile_pre_change_sha and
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
        if plan.get('version') in (7, 8):
            require(prior_sources['candidate'].get('images') == plan['source_images']['candidate'],
                    '079 continuation changed the original candidate images')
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
    resume_post_schema = plan.get('resume_post_schema') is True

    deployed = protected(APP / '.deployed-commit')
    require(deployed.read_text().strip() == profile_pre_change_sha,
            'deployed release changed after the failed activation')
    rows = inventory()
    current = {row['Id']: row for row in rows}
    prior_services = {row.get('id'): row.get('service')
                      for row in previous_state['containers']}
    current_services = {}
    for row in rows:
        service = row['Config']['Labels']['com.docker.compose.service']
        require(service not in current_services,
                'duplicate service in current activation inventory')
        current_services[service] = row
    prior_service_names = list(prior_services.values())
    require(None not in prior_services and
            len(prior_services) == len(previous_state['containers']) and
            len(set(prior_service_names)) == len(prior_service_names),
            'original activation snapshot has an invalid service inventory')
    current_identity_matches = {
        identifier: row['Config']['Labels']['com.docker.compose.service']
        for identifier, row in current.items()
    } == prior_services
    if not current_identity_matches:
        require(resume_post_schema and
                set(current_services) == set(prior_service_names),
                'container inventory differs from the original activation snapshot')
        original_ids = {row['service']: row['id']
                        for row in previous_state['containers']}
        recreated_services = {
            service for service, row in current_services.items()
            if original_ids.get(service) != row['Id']
        }
        require(recreated_services and
                recreated_services <= POST_SCHEMA_RECREATED_WRITERS,
                'post-schema resume found an unreviewed container identity change')
    db = next((row for row in rows
               if row['Config']['Labels']['com.docker.compose.service'] == 'db'), None)
    require(db is not None and db['Id'] == previous_state['db'] and
            db.get('State', {}).get('Running') is True,
            'resume requires the original running database container')
    schema = sql(db['Id'], 'SELECT version_num FROM alembic_version')
    listener = sql(db['Id'], 'SHOW listen_addresses')
    require(not resume_post_schema or plan.get('version') in (5, 7, 8),
            'post-schema continuation is valid only for profile 5, 7 or 8')
    permitted_resume_schemas = (
        {plan['target_schema']} if resume_post_schema else {plan['pre_schema']}
    )
    require(schema in permitted_resume_schemas,
            'resume schema is outside this release profile')
    applications_stopped = all(
        not row.get('State', {}).get('Running', False)
        for row in rows if row['Id'] != db['Id'])
    if resume_post_schema:
        require(applications_stopped and listener == 'localhost',
                'post-schema resume requires the existing maintenance and loopback writer fence')
        require(all(
            row['Id'] == db['Id'] or (
                row.get('State', {}).get('Running') is False and
                row.get('HostConfig', {}).get('RestartPolicy', {}).get('Name') == 'no' and
                row.get('HostConfig', {}).get('RestartPolicy', {}).get(
                    'MaximumRetryCount', 0) == 0
            )
            for row in rows
        ), 'post-schema resume found a running or restartable container')
        verify_503()
        fence_report = collect_fence()
        if not current_identity_matches:
            original_plan_sha = marker['plan_sha256']
            if same_attempt and 'resumed_from' in marker:
                # A retry sees the rebound marker. Keep the review tied to the
                # marker it originally superseded and verify the archive.
                origin = marker['resumed_from']
                archived = read_protected(stage / 'superseded-activation-pending.json')
                require(type(origin) is dict and origin == {
                            'plan_sha256': archived.get('plan_sha256'),
                            'candidate_sha': archived.get('candidate_sha'),
                        } and
                        archived.get('status') == 'activation_in_progress' and
                        archived.get('pre_change_sha') == profile_pre_change_sha and
                        archived.get('target_schema') == plan['target_schema'] and
                        re.fullmatch(r'[0-9a-f]{64}', origin.get('plan_sha256') or '') is not None and
                        re.fullmatch(r'[0-9a-f]{40}', origin.get('candidate_sha') or '') is not None,
                        'superseded activation marker does not match the resume origin')
                original_plan_sha = origin['plan_sha256']
            service_rows = {
                service: {
                    'container_id': row['Id'],
                    'running': row.get('State', {}).get('Running', False),
                    'restart_policy': row.get('HostConfig', {}).get('RestartPolicy', {}),
                }
                for service, row in current_services.items()
            }
            review = {
                'action': 'post_schema_fenced_writer_container_recreation_review',
                'plan_sha256': result['plan_sha256'],
                'original_plan_sha256': original_plan_sha,
                'candidate_sha': plan['approved_candidate_sha'],
                'database_container_id': db['Id'],
                'database_schema': schema,
                'database_listener': listener,
                'original_snapshot_sha256': canonical(previous_state),
                'service_inventory': service_rows,
                'recreated_writer_services': sorted(
                    service for service, row in current_services.items()
                    if original_ids.get(service) != row['Id']
                ),
                'all_application_containers_stopped': True,
                'restart_policies_disabled': True,
                'maintenance_503_verified': True,
                'writer_fence_verified': {
                    'project': fence_report['project'],
                    'faults': fence_report['faults'],
                    'foreign_database_clients': fence_report['foreign_database_clients'],
                    'running_non_database_containers': fence_report[
                        'running_non_database_containers'],
                },
            }
            review_path = stage / 'post-schema-container-recreation-review.json'
            review_bytes = (json.dumps(review, sort_keys=True, separators=(',', ':')) +
                            '\n').encode()
            if review_path.exists() or review_path.is_symlink():
                require(read_protected(review_path) == review,
                        'post-schema container recreation review changed')
            else:
                write_private_file_once(review_path, review_bytes)
    elif applications_stopped and listener == 'localhost':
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

def clear_pending_activation_marker(plan, result, *, operation_kind='schema_migration'):
    protected(PENDING_MARKER)
    marker = read_protected(PENDING_MARKER)
    require(operation_kind in {'schema_migration', 'inventory_opening'} and
            marker.get('operation_kind', 'schema_migration') == operation_kind and
            marker.get('plan_sha256') == result['plan_sha256'] and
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


def review_fields(plan, result, code_hashes=None):
    require(plan.get('version') not in (4, 7, 8) or result.get('evidence_status') == 'validated_isolated_outputs',
            'this profile requires complete validated isolated evidence before activation')
    require(plan.get('recovery_mode') == 'forward_only_no_database_restore',
            'only the explicitly approved forward-only recovery mode is supported')
    # Existing authenticated root custody establishes provenance. Hashes prevent
    # artifact/code mixups; neither JSON assertions nor signatures prove a run.
    protected(ROOT / 'input/receipt.json')
    ci = read_protected(ROOT / 'input/release-gate.json')
    if plan.get('version') in (7, 8):
        require(ci.get('kind') != 'local_exact_candidate', '079 requires hosted Release Gate')
    validate_release_verification(ci, plan)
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
    review = None
    if code_hashes is None:
        review = read_protected(ROOT / 'input/activation-review.json')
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
    if review is not None:
        require(review == expected_review, 'missing exact root operator recovery-mode review')
    return expected_review, ci

def review_candidate():
    plan, result = evidence(require_receipt=True)
    require(plan['version'] in (7, 8) and not plan.get('resume_post_schema')
            and not PENDING_MARKER.exists(), 'only a fresh forward activation can be reviewed here')
    require(not (ROOT / 'input/activation-review.json').exists(), 'review already recorded')
    names = (OPERATOR.name, TOOL.name, COLLECTOR.name, 'recovery-forward-images-077-to-079.py',
             'recovery-forward-probe-077-to-079.py')
    hashes = {name: hashlib.sha256(protected(TOOL.with_name(name)).read_bytes()).hexdigest()
              for name in names}
    fields, _ = review_fields(plan, result, hashes)
    return plan, fields

def prompt_review(terminal):
    require(terminal.isatty(), 'interactive reviewer terminal required')
    plan, fields = review_candidate()
    rp = plan['recovery_point']
    print(json.dumps(dict(candidate=plan['approved_candidate_sha'], current=plan['pre_change_sha'],
                          migration=[plan['pre_schema'], plan['target_schema']], checkpoint=rp['id'],
                          media_completed_at=rp['media_completed_at'], review=fields), indent=2),
          file=terminal)
    print('Independent review only. Confirm the hosted gate and archived-image drill. '
          'Candidate-only recovery. No downgrade or database restore. '
          'If unhealthy, maintenance and writer fences stay in place.', file=terminal)
    while True:
        print('Type APPROVE to record your review or CANCEL to exit: ', end='', flush=True, file=terminal)
        answer = terminal.readline()
        require(answer, 'review cancelled')
        if answer.strip():
            require(answer.strip() == 'APPROVE', 'review cancelled')
            return fields

def record_review(fields):
    # Both locks are now held. Never authorize a plan swapped during the prompt.
    _, current = review_candidate()
    require(fields == current, 'release changed during review')
    write_private_file_once(ROOT / 'input/activation-review.json', json.dumps(current).encode())
    print('Review recorded. No activation performed.')

def activation_gate(plan, result):
    global NGINX
    reviewed, ci = review_fields(plan, result)
    code_hashes = reviewed['runner_code_sha256']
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
    if plan['version'] in (7, 8):
        verify_079_disabled(stage / 'candidate' / plan['approved_candidate_sha'],
                            runtime_override(stage, 'candidate', prepared))
    NGINX = maintenance_image(stage / 'candidate' / plan['approved_candidate_sha'])
    # No pull is attempted after ingress or writer mutation.
    run('docker', 'image', 'inspect', '--format', '{{.Id}}', NGINX)
    return stage, prepared

def verify_runner_provenance(plan_version, code_hashes, candidate_source):
    runner_paths = {
        2: ('068', 'recovery-forward-probe-058-to-068.py', 'recovery-forward-runtime-058-to-068.py'),
        3: ('069', 'recovery-forward-probe-058-to-069.py', 'recovery-forward-runtime-058-to-069.py'),
        4: ('074', 'recovery-forward-probe-058-to-074.py', 'recovery-forward-runtime-058-to-074.py'),
        8: ('080', 'recovery-forward-probe-077-to-079.py', 'recovery-forward-images-077-to-079.py'),
        7: ('079', 'recovery-forward-probe-077-to-079.py', 'recovery-forward-images-077-to-079.py'),
        5: ('077', 'recovery-forward-probe-076-to-077.py', 'recovery-forward-runtime-076-to-077.py'),
    }
    require(plan_version in runner_paths, 'unsupported recovery runner profile')
    suffix, probe_name, runtime_name = runner_paths[plan_version]
    expected_paths = {
        'recovery-controlled-release.sh': candidate_source / 'scripts/recovery-controlled-release.sh',
        probe_name: candidate_source / 'scripts' / probe_name,
        runtime_name: candidate_source / 'scripts' / runtime_name,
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

def observe_host_jobs():
    # Reject unknown AlphaTrade units instead of broad stopping host services.
    units = set(run('systemctl', 'list-unit-files', '--no-legend', '--no-pager').splitlines())
    names = {line.split()[0] for line in units if line.strip()}
    loaded = run('systemctl', 'list-units', '--all', '--plain', '--no-legend', '--no-pager')
    names.update(line.split()[0] for line in loaded.splitlines() if line.strip())
    concrete_names = {name for name in names if not uninstantiated_systemd_template(name)}
    allowed = {'alphatrade-' + name + suffix for name in HOST_JOBS for suffix in ('.service', '.timer')}
    transient_candidates = {name for name in concrete_names if name.startswith('alphatrade-')} - allowed
    for name in transient_candidates:
        recognized = (name in HISTORICAL_UNITS or
                      re.fullmatch(r'alphatrade-release-checkpoint-[0-9a-f]{8}(?:-quiet|-recheck)?\.service', name))
        require(recognized and
                run('systemctl', 'show', name, '--property=Transient', '--value') == 'yes' and
                run('systemctl', 'show', name, '--property=ActiveState', '--value') in {'inactive', 'failed'} and
                run('systemctl', 'show', name, '--property=Job', '--value') in {'', '0'} and
                run('systemctl', 'show', name, '--property=TriggeredBy', '--value') == '' and
                run('systemctl', 'show', name, '--property=Triggers', '--value') == '',
                'unreviewed or active AlphaTrade host unit')
    # A writer need not use our service-name prefix. Inspect command, environment,
    # and filesystem-access properties, not unit-file path names alone. Do not
    # stop unrelated host services; stop the release if a unit needs review.
    for name in sorted(concrete_names - allowed - transient_candidates):
        if not name.endswith(('.service', '.timer', '.path', '.socket')):
            continue
        properties = systemd_property_values(name)
        if name == 'docker.service':
            require(docker_boot_guard_is_safe(properties),
                    'unreviewed Docker host unit or publisher boot guard')
        elif name in {'ckc-inventory-activation@start.service', 'ckc-inventory-activation@resume.service'}:
            require(inventory_supervisor_is_safe(name, properties),
                    'unreviewed inventory supervisor')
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
    return selected

def fence_host_jobs(source):
    selected = observe_host_jobs()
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

def verify_inventory_restored_host_jobs():
    """Check observed host-unit state before recording restoration evidence."""
    units = runtime_state().get('host_units')
    allowed = {'alphatrade-' + job + suffix for job in HOST_JOBS for suffix in ('.service', '.timer')}
    require(type(units) is dict and units and set(units) <= allowed,
            'inventory host-job restoration snapshot missing or outside scope')
    for name, prior in units.items():
        require(type(prior) is dict and prior.get('active') in
                {'active', 'activating', 'reloading', 'inactive', 'failed'} and
                type(prior.get('unit_file_state')) is str and type(prior.get('type')) is str,
                'inventory host-job restoration snapshot invalid')
        loaded = run('systemctl', 'show', name, '--property=LoadState', '--value')
        active = run('systemctl', 'show', name, '--property=ActiveState', '--value')
        if name.startswith(('alphatrade-neon-mirror.', 'alphatrade-neon-publisher-refresh.')) or \
                prior['unit_file_state'] in {'masked', 'masked-runtime'}:
            require(loaded == 'masked' and active in {'inactive', 'failed'},
                    'inventory host-job mask was not preserved')
            continue
        require(loaded == 'loaded' and
                run('systemctl', 'show', name, '--property=UnitFileState', '--value') == prior['unit_file_state'],
                'inventory host-job definition was not restored')
        if prior['type'] != 'oneshot':
            expected = ({'active', 'activating', 'reloading'} if prior['active'] in
                        {'active', 'activating', 'reloading'} else {'inactive', 'failed'})
            require(active in expected, 'inventory host-job active state was not restored')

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

def inventory_capture_database_network(db):
    """Record only the reviewed single-bridge topology before any fencing."""
    networks = db.get('NetworkSettings', {}).get('Networks')
    name = PROJECT + '_default'
    require(type(networks) is dict and set(networks) == {name} and
            db.get('HostConfig', {}).get('NetworkMode') == name,
            'inventory database network topology needs review')
    endpoint = networks[name]
    require(type(endpoint) is dict and type(endpoint.get('NetworkID')) is str and
            re.fullmatch('[0-9a-f]{64}', endpoint['NetworkID']) and
            endpoint.get('IPAMConfig') in (None, {}) and endpoint.get('Links') in (None, []) and
            endpoint.get('DriverOpts') in (None, {}) and endpoint.get('GwPriority', 0) == 0 and
            endpoint.get('GlobalIPv6Address', '') == '' and endpoint.get('GlobalIPv6PrefixLen', 0) == 0,
            'inventory database network endpoint needs review')
    aliases = endpoint.get('Aliases')
    require(type(aliases) is list and 0 < len(aliases) <= 16 and
            all(type(alias) is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9_.-]{0,252}', alias)
                for alias in aliases) and len(set(aliases)) == len(aliases),
            'inventory database aliases need review')
    try:
        address = ipaddress.IPv4Address(endpoint.get('IPAddress', ''))
    except (ipaddress.AddressValueError, TypeError) as exc:
        raise ValueError('inventory database IPv4 address invalid') from exc
    details = json.loads(run('docker', 'network', 'inspect', '--format', '{{json .}}', name))
    labels = details.get('Labels') if type(details) is dict else None
    ipam = details.get('IPAM') if type(details) is dict else None
    configs = ipam.get('Config') if type(ipam) is dict else None
    require(type(details) is dict and details.get('Id') == endpoint['NetworkID'] and
            details.get('Driver') == 'bridge' and details.get('Scope') == 'local' and
            details.get('EnableIPv6') is False and type(details.get('Internal')) is bool and
            details.get('Options') in (None, {}) and type(labels) is dict and
            labels.get('com.docker.compose.project') == PROJECT and
            labels.get('com.docker.compose.network') == 'default' and
            type(ipam) is dict and ipam.get('Driver') == 'default' and ipam.get('Options') in (None, {}) and
            type(configs) is list and len(configs) == 1 and type(configs[0]) is dict and
            set(configs[0]) == {'Subnet', 'Gateway'},
            'inventory database network identity needs review')
    try:
        subnet = ipaddress.IPv4Network(configs[0]['Subnet'])
        gateway = ipaddress.IPv4Address(configs[0]['Gateway'])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError('inventory database network IPAM invalid') from exc
    require(address in subnet and address not in {subnet.network_address, subnet.broadcast_address, gateway} and
            gateway in subnet and endpoint.get('Gateway') == str(gateway),
            'inventory database network address mismatch')
    return {'name': name, 'id': endpoint['NetworkID'], 'address': str(address),
            'aliases': aliases, 'subnet': str(subnet), 'gateway': str(gateway),
            'internal': details['Internal']}

def inventory_validate_saved_database_network(saved):
    """Revalidate protected network metadata against the still-existing bridge."""
    require(type(saved) is dict and set(saved) == {'name', 'id', 'address', 'aliases', 'subnet', 'gateway', 'internal'},
            'inventory saved database network unavailable')
    require(type(saved['name']) is str, 'inventory saved database network name invalid')
    endpoint = {'NetworkID': saved['id'], 'IPAddress': saved['address'], 'Gateway': saved['gateway'],
                'Aliases': saved['aliases'], 'IPAMConfig': None, 'Links': None, 'DriverOpts': None,
                'GwPriority': 0, 'GlobalIPv6Address': '', 'GlobalIPv6PrefixLen': 0}
    synthetic = {'HostConfig': {'NetworkMode': saved['name']},
                 'NetworkSettings': {'Networks': {saved['name']: endpoint}}}
    require(inventory_capture_database_network(synthetic) == saved,
            'inventory saved database network changed')
    return saved

def inventory_offline_fence_observation(manifest, stage, db):
    """Check the stopped-writer boundary without starting or changing the DB."""
    require(STATE_FILE == stage / 'runtime-state.json', 'offline recovery state is not bound to operation')
    inventory_stage_plan(manifest, stage)
    marker = read_protected(PENDING_MARKER)
    require(type(marker) is dict and marker.get('status') == 'activation_in_progress' and
            marker.get('operation_kind') == 'inventory_opening' and
            marker.get('plan_sha256') == canonical(manifest) and
            marker.get('candidate_sha') == manifest.get('deployed_sha') and
            marker.get('pre_change_sha') == manifest.get('deployed_sha') and
            marker.get('target_schema') == manifest.get('schema_revision'),
            'offline recovery marker mismatch')
    require(protected(APP / '.deployed-commit').read_text().strip() == manifest.get('deployed_sha'),
            'offline recovery release changed')
    state = runtime_state()
    require(type(state) is dict and state.get('db') == db and type(db) is str and
            re.fullmatch('[0-9a-f]{64}', db) and type(state.get('listener')) is dict and
            'published_ports' in state['listener'], 'offline recovery database identity mismatch')
    network = inventory_validate_saved_database_network(state.get('db_network'))
    saved = {entry['id']: entry for entry in state.get('containers', [])
             if type(entry) is dict and type(entry.get('id')) is str}
    require(len(saved) == len(state.get('containers', [])) and db in saved and
            saved[db].get('service') == 'db', 'offline recovery snapshot invalid')
    rows = inventory()
    require(len(rows) == len(saved) and {row.get('Id') for row in rows} == set(saved),
            'offline recovery container cohort changed')
    assert_inventory_restart_policies(state)
    for row in rows:
        original = saved[row['Id']]
        require(row.get('Image') == original.get('image') and
                row.get('Config', {}).get('Labels', {}).get('com.docker.compose.service') == original.get('service') and
                (row['Id'] == db or row.get('State', {}).get('Running') is False),
                'offline recovery found a changed or running writer')
    database = next(row for row in rows if row['Id'] == db)
    require(type(database.get('State', {}).get('Running')) is bool and
            database.get('HostConfig', {}).get('PortBindings', {}) == state['listener']['published_ports'] and
            database.get('HostConfig', {}).get('NetworkMode') == network['name'],
            'offline recovery database configuration changed')
    networks = database.get('NetworkSettings', {}).get('Networks')
    require(type(networks) is dict and set(networks) in (set(), {network['name']}),
            'offline recovery database network membership changed')
    if networks:
        require(networks[network['name']].get('NetworkID') == network['id'],
                'offline recovery database network ID changed')
    require(database['State']['Running'] is False or not networks,
            'offline recovery requires a stopped or already detached database')
    peers = json.loads(run('docker', 'network', 'inspect', '--format', '{{json .Containers}}', network['name']))
    require(type(peers) in (dict, type(None)) and not (set(peers or {}) - set(saved)),
            'offline recovery found a foreign network peer')
    stores = {mount['Source'] for mount in database.get('Mounts', [])
              if mount.get('RW') and mount.get('Source')}
    require(stores and all(type(store) is str and Path(store).is_absolute() for store in stores),
            'offline recovery database storage identity unavailable')
    identifiers = run('docker', 'ps', '-q').split()
    for other in (json.loads(run('docker', 'inspect', *identifiers)) if identifiers else []):
        if other.get('Id') in saved:
            continue
        namespace = other.get('HostConfig', {}).get('NetworkMode', '')
        require(not (type(namespace) is str and namespace.startswith('container:') and
                    db.startswith(namespace.removeprefix('container:'))),
                'offline recovery found a foreign database namespace peer')
        for mount in other.get('Mounts', []):
            if not mount.get('Source'):
                continue
            path = Path(mount['Source'])
            require(not any(path == Path(store) or path in Path(store).parents or
                            Path(store) in path.parents for store in stores),
                    'offline recovery found a foreign database storage mutator')
    jobs = state.get('host_units')
    allowed = {'alphatrade-' + job + suffix for job in HOST_JOBS for suffix in ('.service', '.timer')}
    require(type(jobs) is dict and jobs and set(jobs) <= allowed and set(observe_host_jobs()) == set(jobs),
            'offline recovery host-job scope changed')
    for name in sorted(jobs):
        require(run('systemctl', 'show', name, '--property=LoadState', '--value') == 'masked' and
                run('systemctl', 'show', name, '--property=ActiveState', '--value') in {'inactive', 'failed'},
                'offline recovery host-job fence lost')
    verify_503()
    verify_mirror_disabled()
    require(read_protected(PENDING_MARKER) == marker, 'offline recovery marker changed')
    return database, network

def inventory_recover_offline_database(manifest, stage, db):
    """Restart the original stopped DB detached, restore loopback, then reconnect."""
    # Forced disconnection of a stopped container is an Engine-specific behavior;
    # do not extrapolate the isolated rehearsal to an unreviewed version.
    require(run('docker', 'version', '--format', '{{.Server.Version}} {{.Server.APIVersion}}') == '29.7.1 1.55',
            'offline database recovery Docker version is not qualified')
    database, network = inventory_offline_fence_observation(manifest, stage, db)
    saved_image = database['Image']
    try:
        networks = database['NetworkSettings']['Networks']
        if not database['State']['Running'] and networks:
            run('docker', 'network', 'disconnect', '--force', network['name'], db)
        rows = inventory()
        current = next(row for row in rows if row['Id'] == db)
        require(current.get('Image') == saved_image and
                current.get('NetworkSettings', {}).get('Networks') == {},
                'offline database did not detach completely')
        if not current.get('State', {}).get('Running'):
            run('docker', 'start', db)
        current = next(row for row in inventory() if row['Id'] == db)
        require(current.get('Image') == saved_image and current.get('State', {}).get('Running') is True and
                current.get('NetworkSettings', {}).get('Networks') == {} and
                current.get('NetworkSettings', {}).get('Ports') == {},
                'offline database started with an unexpected network or published port')
        for attempt in range(30):
            try:
                identity = sql(db, 'SELECT current_database()')
                break
            except subprocess.SubprocessError:
                if attempt == 29:
                    raise
                time.sleep(1)
        require(identity == manifest.get('database') and
                sql(db, 'SELECT version_num FROM alembic_version') == manifest.get('schema_revision') and
                sql(db, 'SELECT system_identifier::text FROM pg_catalog.pg_control_system()') == manifest.get('system_identifier'),
                'offline database identity changed')
        sql(db, "ALTER SYSTEM SET listen_addresses TO 'localhost'")
        require(restart_database(db) == 'localhost', 'offline database listener was not restricted')
        current = next(row for row in inventory() if row['Id'] == db)
        require(current.get('State', {}).get('Running') is True and
                current.get('NetworkSettings', {}).get('Networks') == {} and
                current.get('NetworkSettings', {}).get('Ports') == {},
                'offline database regained a network during restart')
        inventory_offline_fence_observation(manifest, stage, db)
        args = ['docker', 'network', 'connect']
        for alias in network['aliases']:
            args.extend(('--alias', alias))
        args.extend(('--ip', network['address'], network['name'], db))
        run(*args)
        attached = next(row for row in inventory() if row['Id'] == db)
        endpoints = attached.get('NetworkSettings', {}).get('Networks')
        require(type(endpoints) is dict and set(endpoints) == {network['name']},
                'offline database reconnected to an unexpected network')
        endpoint = endpoints[network['name']]
        require(endpoint.get('NetworkID') == network['id'] and endpoint.get('IPAddress') == network['address'] and
                type(endpoint.get('Aliases')) is list and set(endpoint['Aliases']) == set(network['aliases']) and
                sql(db, 'SHOW listen_addresses') == 'localhost',
                'offline database network or listener changed during reconnect')
        assert_inventory_fence(manifest, stage, db)
        return {'status': 'fenced', 'database_container': db, 'writer_fence': 'rechecked'}
    except BaseException:
        # Once the offline boundary is accepted, uncertainty must leave the
        # original database stopped even if its state changed unexpectedly.
        try:
            run('docker', 'stop', '--time', '30', db)
        except (OSError, ValueError, subprocess.SubprocessError):
            print('Offline database stop failed; lock and maintenance must be retained.', file=sys.stderr)
        raise

def fence(plan, stage, result, resume=False, *, operation_kind='schema_migration'):
    global STATE_FILE
    require(operation_kind in {'schema_migration', 'inventory_opening'}, 'invalid activation kind')
    STATE_FILE = stage / 'runtime-state.json'
    rows = inventory()
    db = next(row for row in rows if row['Config']['Labels']['com.docker.compose.service'] == 'db')
    listener = listener_configuration(db['Id'])
    observed_schema = sql(db['Id'], 'SELECT version_num FROM alembic_version')
    resume_post_schema = resume and plan.get('version') in (5, 7, 8) and plan.get('resume_post_schema') is True
    permitted_schemas = {plan['target_schema']} if resume_post_schema else {plan['pre_schema']}
    require(observed_schema in permitted_schemas,
            'database no longer at a reviewed resume boundary')
    if resume_post_schema:
        applications_stopped = all(
            not row.get('State', {}).get('Running', False)
            for row in rows if row['Id'] != db['Id'])
        require(applications_stopped and sql(db['Id'], 'SHOW listen_addresses') == 'localhost',
                'post-schema fence requires stopped applications and loopback-only PostgreSQL')
        verify_503()
        collect_fence()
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
        state = {'db': db['Id'], 'listener': listener, 'containers': [
            {'id': row['Id'], 'service': row['Config']['Labels']['com.docker.compose.service'],
             'running': row.get('State', {}).get('Running', False),
             'restart_policy': row['HostConfig'].get('RestartPolicy', {'Name': 'no'}),
             **({'image': row['Image']} if operation_kind == 'inventory_opening' else {})}
            for row in rows]}
        if operation_kind == 'inventory_opening':
            state['db_network'] = inventory_capture_database_network(db)
        save_runtime_state(state)
    require(state['db'] == db['Id'], 'database identity changed since original fence')
    create_pending_activation_marker(plan, result, resume=resume, operation_kind=operation_kind)
    if operation_kind == 'inventory_opening':
        # A reboot during restoration must not restart an exposed database
        # independently of the still-pending inventory operation.
        run('docker', 'update', '--restart=no', db['Id'])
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
    expected_fenced_schema = plan['target_schema'] if resume_post_schema else plan['pre_schema']
    require(sql(db['Id'], 'SELECT version_num FROM alembic_version') == expected_fenced_schema,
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

def verify_079_disabled(source, override):
    services = json.loads(compose(source, override, 'config', '--format', 'json'))['services']
    flags = ('WHATSAPP_ENABLED', 'WHATSAPP_LIVE_ENABLED', 'WHATSAPP_FLOWS_ENABLED',
             'WHATSAPP_MARKETING_ENABLED')
    for name in ('app', 'worker', 'worker-media', 'worker-maintenance'):
        environment = services[name]['environment']
        require(all(environment.get(flag, 'false') == 'false' for flag in flags) and
                not environment.get('WHATSAPP_PILOT_RECIPIENTS') and
                not environment.get('WHATSAPP_OWNER_APPROVAL'),
                '079 requires WhatsApp off and an empty pilot allowlist')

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
    if plan.get('version') in (5, 7, 8):
        require(role == 'candidate' and
                plan['post_schema_fallback_sha'] == plan['approved_candidate_sha'] and
                prepared['sources']['candidate']['sha'] == plan['approved_candidate_sha'] and
                prepared['sources']['post_schema_fallback']['sha'] == plan['approved_candidate_sha'] and
                prepared['sources']['candidate']['images'] == plan['source_images']['candidate'] and
                prepared['sources']['post_schema_fallback']['images'] == plan['source_images']['post_schema_fallback'] and
                prepared['sources']['candidate']['images'] ==
                prepared['sources']['post_schema_fallback']['images'],
                'target schema permits only the exact reviewed candidate image set')
    source = stage / role / prepared['sources'][role]['sha']
    override = runtime_override(stage, role, prepared)
    if plan.get('version') in (7, 8):
        verify_079_disabled(source, override)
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
    except BaseException as failure:
        run('docker', 'stop', '--time', '30', db)
        # During inventory recovery a definitively stopped, restart-disabled DB
        # is itself a fail-closed boundary. It can later be started offline.
        if isinstance(failure, (ValueError, OSError, subprocess.SubprocessError)) and \
                not isinstance(failure, InterruptedError) and PENDING_MARKER.exists() and \
                read_protected(PENDING_MARKER).get('operation_kind') == 'inventory_opening':
            stopped = run('docker', 'inspect', '--format', '{{.State.Running}}', db) == 'false'
            policy = json.loads(run('docker', 'inspect', '--format', '{{json .HostConfig.RestartPolicy}}', db))
            if stopped and type(policy) is dict and policy.get('Name') in {'', 'no'} and \
                    type(policy.get('MaximumRetryCount')) is int and policy['MaximumRetryCount'] == 0:
                return
        raise

def refence_host_jobs():
    if STATE_FILE and STATE_FILE.exists():
        fence_host_jobs(STATE_FILE.parent)

def refence_inventory_database_policy():
    if STATE_FILE is None or not (PENDING_MARKER.exists() or PENDING_MARKER.is_symlink()):
        return
    marker = read_protected(PENDING_MARKER)
    if marker.get('operation_kind', 'schema_migration') != 'inventory_opening':
        return
    db = runtime_state().get('db')
    require(type(db) is str and re.fullmatch('[0-9a-f]{64}', db),
            'inventory database restart identity unavailable')
    run('docker', 'update', '--restart=no', db)

def refence():
    successful = True
    for operation in (refence_inventory_database_policy, stop_writers, start_maintenance,
                      verify_503, refence_host_jobs, refence_listener):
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

def verify_post_schema_resume(plan, result, db, stage):
    """Continue activation at the reviewed target without re-running an already committed migration."""
    require(plan.get('version') in (5, 7, 8) and plan.get('resume_post_schema') is True,
            'activation-only resume requires an explicit target-schema continuation plan')
    observed_schema = sql(db, 'SELECT version_num FROM alembic_version')
    require(observed_schema == plan['target_schema'],
            'activation-only resume requires the committed target schema')
    record = {
        'action': 'verify_existing_target_schema_without_rerunning_main_migration',
        'candidate_sha': plan['approved_candidate_sha'],
        'migration_head': observed_schema,
        'plan_sha256': result['plan_sha256'],
        'recovery_point_id': plan['recovery_point']['id'],
    }
    path = stage / 'post-schema-resume.json'
    content = (json.dumps(record, sort_keys=True, separators=(',', ':')) + '\n').encode()
    if path.exists() or path.is_symlink():
        require(read_protected(path) == record,
                'existing post-schema continuation evidence conflicts with this plan')
    else:
        write_private_file_once(path, content)
    return record

def activate_steps(plan, stage, prepared, db, result):
    candidate = plan['approved_candidate_sha']
    source = stage / 'candidate' / candidate
    override = runtime_override(stage, 'candidate', prepared)
    if plan.get('version') in (7, 8):
        verify_079_disabled(source, override)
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
    elif plan.get('version') in (5, 7, 8) and plan.get('resume_post_schema') is True:
        verify_post_schema_resume(plan, result, db, stage)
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
    require(plan.get('version') != 6, '079 is local rehearsal only; root activation and resume are unqualified')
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
    expected_pre_change_sha = profile.get('pre_change_sha', PRE)
    expected_post_schema_sha = (plan['approved_candidate_sha'] if plan['version'] in (5, 7, 8)
                                else profile['post_schema_fallback_sha'])
    require(plan['pre_change_sha'] == expected_pre_change_sha,
            'pre-change SHA does not match the reviewed profile')
    require(plan['post_schema_fallback_sha'] == expected_post_schema_sha,
            'incompatible fallback')
    protected(APP / '.deployed-commit')
    require((APP / '.deployed-commit').read_text().strip() == expected_pre_change_sha,
            'deployed identity changed; prepare a new plan')
    rp = plan['recovery_point']
    metadata_path = Path('/var/lib/ckc-backup/recovery-points') / (rp['id'] + '.json')
    metadata = load_json(metadata_path, module)
    if plan['version'] in (7, 8):
        verify_079_checkpoint(rp, metadata, metadata_path)
    expected_recovery_schema = (plan['target_schema'] if plan.get('resume_post_schema') is True
                                else plan['pre_schema'])
    require(metadata.get('schemaVersion') == 2 and metadata.get('status') == 'verified' and
            metadata.get('evidenceScope') == 'release_checkpoint' and
            metadata.get('applicationReleaseSha') == expected_pre_change_sha and
            metadata.get('database', {}).get('migrationHead') == expected_recovery_schema and
            metadata.get('database', {}).get('checksum') == rp['database_checksum'] and
            metadata.get('media', {}).get('manifestChecksum') == rp['media_manifest_checksum'],
            'Recovery Point metadata identity mismatch')
    fresh_recovery_point(metadata)
    return plan, result

def verify_079_checkpoint(rp, metadata, path):
    require(metadata.get('recoveryPointId') == rp['id'] and
            hashlib.sha256(path.read_bytes()).hexdigest() == rp['metadata_sha256'] and
            metadata.get('createdAt') == rp['created_at'] and
            metadata.get('database', {}).get('completedAt') == rp['database_completed_at'] and
            metadata.get('media', {}).get('completedAt') == rp['media_completed_at'] and
            metadata.get('media', {}).get('appendPreserving') is True and
            metadata.get('verification', {}).get('backupMode') == rp['verification_mode'],
            '079 Recovery Point does not match protected checkpoint metadata')

def fresh_recovery_point(metadata, now=None):
    require(metadata.get('schemaVersion') == 2,
            'Recovery Point evidence schema is not release-qualified')
    require(metadata.get('evidenceScope') == 'release_checkpoint',
            'Recovery Point is not release-bound')
    require(metadata.get('database', {}).get('archiveAvailable') is True,
            'Recovery Point database archive is unavailable')
    manifest_checksum = metadata.get('media', {}).get('manifestChecksum')
    require(type(manifest_checksum) is str and
            re.fullmatch('[0-9a-f]{64}', manifest_checksum) is not None and
            metadata.get('verification', {}).get('manifestSha256') == manifest_checksum and
            metadata.get('verification', {}).get('mediaReferencesManifestSha256') == manifest_checksum and
            metadata.get('verification', {}).get('mediaReferencesStatus') == 'success',
            'Recovery Point media verification lineage mismatch')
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
    parsed_reports = {}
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
        parsed_reports[label] = completed_at
    require(parsed_reports['verification.backupCompletedAt'] >= max(
                parsed_reports['database.completedAt'], parsed_reports['media.completedAt']) and
            parsed_reports['verification.mediaReferencesCompletedAt'] >=
                parsed_reports['verification.backupCompletedAt'],
            'Recovery Point report order is invalid')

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

def verified_prior_pre_change_images(profile_version, profile, candidate_sha,
                                     observed_images, current_archive_sha256):
    """Reuse only an exact, protected profile-5 pre-change build when a stopped
    container's immutable image has been removed from the local Docker store.
    """
    required_services = set(profile['image_sets']['pre_change'])
    require(set(observed_images) == required_services,
            'pre-change image service set differs from reviewed profile')
    unavailable = False
    for service, image in observed_images.items():
        require(type(image) is str and re.fullmatch('sha256:[0-9a-f]{64}', image),
                'invalid pre-change immutable image identity')
        try:
            actual = run('docker', 'image', 'inspect', '--format', '{{.Id}}', image)
        except subprocess.CalledProcessError as exc:
            if (exc.returncode == 1 and
                    'no such image' in str(getattr(exc, 'stderr', '')).lower()):
                unavailable = True
                break
            raise
        require(actual == image, 'pre-change image identity mismatch')
    if not unavailable:
        return observed_images, None

    require(profile_version == 5,
            'missing pre-change image cannot use a prior build outside profile 5')
    marker = read_protected(PENDING_MARKER)
    require(type(marker) is dict, 'active recovery marker is invalid')
    prior_candidate_sha = marker.get('candidate_sha')
    require(marker.get('status') == 'activation_in_progress' and
            marker.get('pre_change_sha') == profile.get('pre_change_sha') and
            marker.get('target_schema') == profile.get('target_schema') and
            type(prior_candidate_sha) is str and
            re.fullmatch('[0-9a-f]{40}', prior_candidate_sha) is not None and
            prior_candidate_sha != candidate_sha,
            'active recovery marker cannot authorize prior pre-change images')
    repository = protected(ROOT / 'source.git', directory=True)
    run('git', '--git-dir=' + str(repository), 'merge-base', '--is-ancestor',
        prior_candidate_sha, candidate_sha)

    prior_build = protected(ROOT / ('build-' + prior_candidate_sha), directory=True)
    prior_manifest = read_protected(prior_build / 'build.json')
    require(type(prior_manifest) is dict and
            prior_manifest.get('profile_version') == 5 and
            prior_manifest.get('candidate_sha') == prior_candidate_sha and
            prior_manifest.get('post_schema_fallback_sha') == prior_candidate_sha,
            'prior root build does not match the active profile-5 marker')
    sources = prior_manifest.get('sources')
    prior_source = sources.get('pre_change') if type(sources) is dict else None
    expected_pre_sha = profile.get('pre_change_sha')
    require(type(prior_source) is dict and
            prior_source.get('sha') == expected_pre_sha and
            type(prior_source.get('archive_sha256')) is str and
            re.fullmatch('[0-9a-f]{64}', prior_source['archive_sha256']) is not None and
            type(prior_source.get('images')) is dict and
            set(prior_source['images']) == required_services,
            'prior root build has no exact pre-change image set')
    archive_path = protected(
        prior_build / 'pre_change' / (expected_pre_sha + '.tar'))
    with archive_path.open('rb') as stream:
        prior_archive_sha256 = hashlib.file_digest(stream, 'sha256').hexdigest()
    require(prior_archive_sha256 == prior_source['archive_sha256'] and
            prior_archive_sha256 == current_archive_sha256,
            'prior root build source archive differs from the current pre-change source')

    prior_images = prior_source['images']
    for service, image in prior_images.items():
        require(type(image) is str and re.fullmatch('sha256:[0-9a-f]{64}', image),
                'prior root build contains an invalid pre-change image identity')
        require(run('docker', 'image', 'inspect', '--format', '{{.Id}}', image) == image,
                'verified prior pre-change image is unavailable')
    return prior_images, prior_candidate_sha

def inventory_validate_source(manifest, stage):
    """Compare the staged archive and extracted source to the exact Git commit."""
    sha = manifest['deployed_sha']
    require(type(sha) is str and re.fullmatch('[0-9a-f]{40}', sha), 'invalid inventory release identity')
    candidate = protected(stage / 'candidate', directory=True)
    record_path = candidate / 'source.json'
    record = read_protected(record_path)
    require(stat.S_IMODE(record_path.stat().st_mode) == 0o600 and type(record) is dict and
            set(record) == {'sha', 'archive_sha256'} and record['sha'] == sha and
            type(record['archive_sha256']) is str and re.fullmatch('[0-9a-f]{64}', record['archive_sha256']),
            'inventory source record invalid')
    tar_path = protected(candidate / (sha + '.tar'))
    with tar_path.open('rb') as stream:
        checksum = hashlib.file_digest(stream, 'sha256').hexdigest()
    require(checksum == record['archive_sha256'], 'inventory source archive changed')
    repository = protected(ROOT / 'source.git', directory=True)
    require(run('git', '--git-dir=' + str(repository), 'rev-parse', sha + '^{commit}') == sha,
            'inventory source commit unavailable')
    check = stage / ('.source-check-' + str(os.getpid()) + '-' + str(time.time_ns()) + '.tar')
    try:
        # O_EXCL prevents git from overwriting a pre-existing path.
        descriptor = os.open(check, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        os.close(descriptor)
        run('git', '--git-dir=' + str(repository), 'archive', '--format=tar', '--output=' + str(check), sha)
        with check.open('rb') as stream:
            require(hashlib.file_digest(stream, 'sha256').hexdigest() == checksum,
                    'inventory source archive differs from Git commit')
    finally:
        check.unlink(missing_ok=True)
    source = protected(candidate / sha, directory=True)
    with tarfile.open(tar_path) as stream:
        for member in stream.getmembers():
            require(not member.issym() and not member.islnk() and
                    (member.isfile() or member.isdir()) and not Path(member.name).is_absolute() and
                    '..' not in Path(member.name).parts, 'unsafe inventory source archive member')
            path = protected(source / member.name, directory=member.isdir())
            if member.isfile():
                require(path.read_bytes() == stream.extractfile(member).read(), 'inventory source changed')
    return source

def inventory_prepare():
    """Create or verify protected immutable inputs without fencing or DB writes."""
    manifest = read_protected(ROOT / 'input/inventory-activation.json')
    observation = inventory_preflight()
    operation = canonical(manifest)
    require(observation.get('status') == 'preflight_incomplete' and
            observation.get('operation_sha256') == operation, 'inventory preflight changed during preparation')
    stage = ROOT / ('inventory-' + operation)
    if not stage.exists() and not stage.is_symlink():
        stage.mkdir(mode=0o700)
        sync_directory(ROOT)
    protected(stage, directory=True)
    require(stat.S_IMODE(stage.stat().st_mode) == 0o700, 'inventory stage must be mode 0700')
    inventory_stage_plan(manifest, stage, prepare=True)
    candidate = stage / 'candidate'
    if not candidate.exists() and not candidate.is_symlink():
        temporary = stage / ('.candidate-' + str(os.getpid()) + '-' + str(time.time_ns()))
        temporary.mkdir(mode=0o700)
        try:
            _source, checksum = archive(manifest['deployed_sha'], temporary)
            record = {'sha': manifest['deployed_sha'], 'archive_sha256': checksum}
            write_private_file_once(temporary / 'source.json',
                                    (json.dumps(record, sort_keys=True, separators=(',', ':')) + '\n').encode())
            require(not candidate.exists() and not candidate.is_symlink(), 'inventory source already prepared')
            os.rename(temporary, candidate)
            sync_directory(stage)
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)
    inventory_validate_source(manifest, stage)
    return {'status': 'prepared_only', 'operation_sha256': operation,
            'activation_authorized': False, 'writer_fence': 'not_checked'}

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
    pre_change_images = plan['source_images']['pre_change']
    reused_from_candidate = None
    if bootstrap and plan['version'] == 5:
        profile = plan.get('_profile')
        require(type(profile) is dict, 'profile-5 bootstrap profile missing')
        pre_change_images, reused_from_candidate = verified_prior_pre_change_images(
            plan['version'], profile,
            plan['approved_candidate_sha'], pre_change_images, checksum)
        plan['source_images']['pre_change'] = pre_change_images
    for expected in pre_change_images.values():
        require(run('docker', 'image', 'inspect', '--format', '{{.Id}}', expected) == expected,
                'pre-change immutable image missing')
    records['pre_change'] = {'sha': pre_sha, 'archive_sha256': checksum,
                             'images': pre_change_images}
    if reused_from_candidate:
        records['pre_change']['reused_from_build_candidate_sha'] = reused_from_candidate
        print(json.dumps({'status': 'pre_change_images_reused',
                          'source_build_candidate_sha': reused_from_candidate,
                          'source_sha': pre_sha}, sort_keys=True), file=sys.stderr)
    for role in ('candidate', 'post_schema_fallback'):
        sha = (plan['approved_candidate_sha'] if role == 'candidate'
               else plan['post_schema_fallback_sha'])
        work = stage / role
        work.mkdir(mode=0o700)
        source, checksum = archive(sha, work)
        if plan['version'] in (5, 7, 8) and role == 'post_schema_fallback':
            # 077 has no compatible old binary. Reuse the candidate's measured
            # immutable image IDs; recovery may start this exact source only.
            candidate = records['candidate']
            records[role] = {
                'sha': sha,
                'archive_sha256': checksum,
                'images': candidate['images'],
            }
            continue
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
        if plan['version'] in (7, 8):
            for entry in images.values():
                entry['build'] = {'labels': {'org.opencontainers.image.revision': sha}}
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
            type(request['profile_version']) is int and request['profile_version'] in (1, 2, 3, 4, 5, 7, 8) and
            re.fullmatch('[0-9a-f]{40}', request['approved_candidate_sha']) is not None,
            'exact root-reviewed candidate build request required')
    protected(TOOL)
    spec = importlib.util.spec_from_file_location('recovery_release_plan', TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    profile = module.plan_profile(request['profile_version'])
    protected(APP / '.deployed-commit')
    pre_change_sha = profile.get('pre_change_sha', PRE)
    require((APP / '.deployed-commit').read_text().strip() == pre_change_sha,
            'pre-change release mismatch')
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
        'pre_change_sha': pre_change_sha,
        'pre_schema': profile['pre_schema'],
        'target_schema': profile['target_schema'],
        'post_schema_fallback_sha': (request['approved_candidate_sha']
                                     if request['profile_version'] in (5, 7, 8)
                                     else profile['post_schema_fallback_sha']),
        'source_images': {'pre_change': observed},
        '_profile': profile,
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
    parser.add_argument('phase', choices=('steps', 'build', 'validate', 'review', 'prepare', 'inventory-prepare',
                                          'activate', 'resume', 'inventory-preflight',
                                          'inventory-resume-preflight', 'inventory-emergency-refence',
                                          'inventory-start', 'inventory-resume'))
    args = parser.parse_args()
    if args.phase == 'steps':
        print(STEPS)
        return 0
    require(os.geteuid() == 0, 'explicit root operator required')
    protected(ROOT, directory=True)
    if args.phase == 'inventory-preflight':
        print(json.dumps(inventory_preflight(), sort_keys=True))
        return 0
    if args.phase == 'inventory-resume-preflight':
        print(json.dumps(inventory_resume_preflight(), sort_keys=True))
        return 0
    if args.phase == 'review':
        # stdin carries this embedded program. Use the controlling terminal only.
        with open('/dev/tty', 'rb+', buffering=0) as raw, io.TextIOWrapper(raw, encoding='utf-8') as terminal:
            fields = prompt_review(terminal)
    descriptor = os.open(ROOT / 'operator.lock', os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, 'w') as lock:
        protected(ROOT / 'operator.lock')
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        protected(LOCK.parent, directory=True)
        shared_fd = os.open(LOCK, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o600)
        with os.fdopen(shared_fd, 'w') as shared:
            protected(LOCK)
            fcntl.flock(shared, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if args.phase == 'review':
                record_review(fields)
                return 0
            if args.phase == 'inventory-prepare':
                print(json.dumps(inventory_prepare(), sort_keys=True))
                return 0
            if args.phase == 'inventory-emergency-refence':
                print(json.dumps(inventory_emergency_refence(), sort_keys=True))
                return 0
            if args.phase in {'inventory-start', 'inventory-resume'}:
                print(json.dumps(inventory_run_supervised(args.phase.removeprefix('inventory-'), lock, shared),
                                 sort_keys=True))
                return 0
            if args.phase == 'build':
                bootstrap_build()
                return 0
            plan, result = evidence(require_receipt=args.phase != 'prepare')
            if args.phase in {'activate', 'resume'} and plan.get('resume_post_schema') is True:
                require(args.phase == 'resume',
                        'post-schema continuation must use the guarded resume phase')
            if args.phase == 'validate':
                print(json.dumps(result, sort_keys=True))
            elif args.phase == 'prepare':
                prepare(plan, result)
            else:
                stage, prepared = activation_gate(plan, result)
                # An unfenceable command-line override must reject before the
                # failure-maintenance block, which deliberately stops writers.
                preflight_listener()
                if plan.get('version') in (5, 7, 8):
                    # Detect a conflicting host unit before entering the path
                    # that records a pending activation and can retain 503.
                    # fence_host_jobs still checks the inventory under the locks.
                    observe_host_jobs()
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
              (str(exc) if isinstance(exc, (ValueError, RecoveryCommandError))
               else type(exc).__name__), file=sys.stderr)
        sys.exit(1)
PY
