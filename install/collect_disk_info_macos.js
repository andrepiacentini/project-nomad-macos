// Project N.O.M.A.D. — macOS disk info collector (JavaScript for Automation)
//
// Run with: osascript -l JavaScript collect_disk_info_macos.js
// Prints the same JSON schema the Linux collector writes ({ diskLayout: { blockdevices }, fsSize }), built
// from `diskutil ... -plist`, so it needs nothing beyond what ships with macOS.
//
// - Only physical disks are listed (internal, external SSDs/HDDs, USB sticks); disk images such as the
//   Xcode simulator runtimes are left out.
// - APFS volumes share their container's space, so usage is reported once per container
//   (Capacity Ceiling / Capacity Not Allocated) instead of summing every volume.
// - Other filesystems (exFAT, FAT32, HFS+, NTFS) are reported per mounted partition.

ObjC.import('Foundation')

const app = Application.currentApplication()
app.includeStandardAdditions = true

function run() {
  const physical = diskutilPlist('list -plist physical')
  const apfs = diskutilPlist('apfs list -plist')
  const containers = (apfs && apfs.Containers) || []

  const blockdevices = []
  const fsSize = []

  for (const diskId of physical.WholeDisks || []) {
    const info = diskutilPlist(`info -plist ${diskId}`)
    if (!info) continue

    const entry = (physical.AllDisksAndPartitions || []).find((d) => d.DeviceIdentifier === diskId) || {}
    const partitions = entry.Partitions || []
    const children = []
    const volumeNames = []

    for (const part of partitions) {
      const container = containers.find((c) =>
        (c.PhysicalStores || []).some((store) => store.DeviceIdentifier === part.DeviceIdentifier)
      )

      // Apple Silicon's hidden boot/recovery containers (iSCPreboot, Recovery) aren't user storage
      if (['Apple_APFS_ISC', 'Apple_APFS_Recovery'].includes(part.Content)) {
        if (container) children.push(child(container.ContainerReference, Number(container.CapacityCeiling) || 0))
        continue
      }

      if (container) {
        // APFS: one filesystem entry per container, labelled after its main volume
        const ceiling = Number(container.CapacityCeiling) || 0
        const free = Number(container.CapacityFree) || 0
        const volumes = container.Volumes || []
        const main = pickMainVolume(volumes)
        const mount = main ? mountPointOf(main) : ''

        children.push(child(container.ContainerReference, ceiling))
        if (ceiling > 0 && mount) {
          fsSize.push(fsEntry(`/dev/${container.ContainerReference}`, ceiling, free, mount))
          if (main && main.Name) volumeNames.push(main.Name)
        }
        continue
      }

      // Non-APFS partition: only mounted ones have usage figures
      const partInfo = part.MountPoint ? diskutilPlist(`info -plist ${part.DeviceIdentifier}`) : null
      const total = partInfo ? Number(partInfo.TotalSize || partInfo.Size) || 0 : 0
      const free = partInfo ? Number(partInfo.FreeSpace || partInfo.APFSContainerFree) || 0 : 0

      children.push(child(part.DeviceIdentifier, Number(part.Size) || total))
      if (part.MountPoint && total > 0) {
        fsSize.push(fsEntry(`/dev/${part.DeviceIdentifier}`, total, free, part.MountPoint))
        if (part.VolumeName) volumeNames.push(part.VolumeName)
      }
    }

    // A disk formatted without a partition table (some USB sticks) is mounted as a whole
    if (partitions.length === 0 && entry.MountPoint) {
      const total = Number(info.TotalSize || info.Size) || 0
      const free = Number(info.FreeSpace) || 0
      if (total > 0) {
        fsSize.push(fsEntry(`/dev/${diskId}`, total, free, entry.MountPoint))
        if (entry.VolumeName) volumeNames.push(entry.VolumeName)
      }
    }

    const internal = info.Internal === true
    blockdevices.push({
      name: diskId,
      label: volumeNames.join(', '),
      size: String(Number(info.TotalSize || info.Size) || 0),
      type: 'disk',
      model: String(info.MediaName || info.IORegistryEntryName || 'Unknown').trim(),
      serial: '',
      vendor: '',
      rota: info.SolidState === false,
      tran: String(info.BusProtocol || ''),
      external: !internal,
      removable: info.RemovableMedia === true || info.Ejectable === true || !internal,
      children,
    })
  }

  return JSON.stringify({ diskLayout: { blockdevices }, fsSize })
}

function child(name, size) {
  return { name, size: String(size || 0), type: 'part', model: '', serial: '', vendor: '', rota: false, tran: '' }
}

function fsEntry(fs, size, free, mount) {
  const used = Math.max(0, size - free)
  return {
    fs,
    size,
    used,
    available: free,
    use: size > 0 ? Math.round((used / size) * 10000) / 100 : 0,
    mount,
  }
}

// The volume users know a container by: the system volume ("/"), else the Data volume,
// else the first mounted non-system volume (e.g. "MySanDIsk" on an external SSD)
function pickMainVolume(volumes) {
  const hasRole = (v, role) => (v.Roles || []).includes(role)
  const mounted = volumes.filter((v) => mountPointOf(v))
  return (
    volumes.find((v) => hasRole(v, 'System')) ||
    volumes.find((v) => hasRole(v, 'Data')) ||
    mounted.find((v) => !(v.Roles || []).some((r) => ['Preboot', 'Recovery', 'VM', 'Update', 'xART', 'Hardware'].includes(r))) ||
    mounted[0] ||
    null
  )
}

const mountCache = {}
function mountPointOf(volume) {
  const id = volume.DeviceIdentifier
  if (!id) return ''
  if (!(id in mountCache)) {
    const info = diskutilPlist(`info -plist ${id}`)
    // The sealed system volume is mounted through a snapshot, so it has no MountPoint of its own
    const roles = volume.Roles || []
    mountCache[id] = (info && info.MountPoint) || (roles.includes('System') ? '/' : '')
  }
  return mountCache[id]
}

function diskutilPlist(args) {
  try {
    const xml = app.doShellScript(`/usr/sbin/diskutil ${args}`, { alteringLineEndings: false })
    const data = $(xml).dataUsingEncoding($.NSUTF8StringEncoding)
    const parsed = $.NSPropertyListSerialization.propertyListWithDataOptionsFormatError(data, 0, null, null)
    return ObjC.deepUnwrap(parsed)
  } catch (e) {
    return null
  }
}
