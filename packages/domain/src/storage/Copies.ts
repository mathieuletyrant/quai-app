/**
 * Copies (GLOSSARY): who still holds each file the torrents seed, told by Quai Home's disk. Radarr
 * and Sonarr import a download as a hardlink: one more path to the very file the torrent seeds, a
 * copy that takes no more room. A file's room comes back once its last copy goes. Pure: the caller
 * reads the download clients and the disk; this counts. A torrent whose files weren't all seen is
 * left out: its copies can't be counted.
 */
import type { DiskFile } from "../home/HomeLink.ts"
import type { FinishedTorrent } from "../integrations/downloadClient.ts"

/** A torrent's file on the disk; undefined when Quai Home can't see it. */
export type SeededFile = DiskFile | undefined

export interface CopiesInput {
  /** Every finished torrent. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  /** Each torrent's files on the disk, by lowercase hash; a torrent missing: its files weren't read. */
  readonly files: ReadonlyMap<string, ReadonlyArray<SeededFile>>
}

/** One file on the disk, and its copies. */
export interface CopiedFile {
  /** Its device and inode. */
  readonly id: string
  /** The copies that are torrents': each path a torrent has for it (two torrents on one path are one). */
  readonly seeded: number
  /** The copies that are no torrent's: the library's import, or any other path the disk has for it. */
  readonly elsewhere: number
}

/** Torrents sharing files (one grabbed, and its cross-seeds linked to its files), with those files' copies. */
export interface Copies {
  /** In the order the client lists them. */
  readonly torrents: ReadonlyArray<FinishedTorrent>
  readonly files: ReadonlyArray<CopiedFile>
}

/** A torrent's hash as Quai compares them: lowercase. */
export const hashOf = (torrent: FinishedTorrent) => torrent.hash.toLowerCase()

/** The torrents whose every file Quai Home sees, with those files. */
const seenTorrents = (input: CopiesInput) =>
  input.torrents.flatMap((torrent) => {
    const files = input.files.get(hashOf(torrent))
    if (files === undefined || files.length === 0 || files.some((file) => file === undefined)) return []
    return [{ torrent, files: files as ReadonlyArray<DiskFile> }]
  })

type Seen = ReturnType<typeof seenTorrents>[number]

/** Each file's copies, told by the torrents' files: the paths they have for it, and the links that are none of those. */
const copiedFiles = (seeded: ReadonlyArray<DiskFile>) => {
  const paths = new Map<string, Set<string>>()
  for (const file of seeded) {
    const knownPaths = paths.get(file.id)
    if (knownPaths === undefined) paths.set(file.id, new Set([file.realPath]))
    else knownPaths.add(file.realPath)
  }
  return (file: DiskFile): CopiedFile => {
    const seeded = paths.get(file.id)?.size ?? 0
    return { id: file.id, seeded, elsewhere: Math.max(0, file.links - seeded) }
  }
}

/** The torrents grouped by the files they share. */
const crossSeeded = (torrentsSeen: ReadonlyArray<Seen>): ReadonlyArray<ReadonlyArray<Seen>> => {
  const groupOf = new Map<string, Array<Seen>>()
  const groups = new Set<Array<Seen>>()
  for (const member of torrentsSeen) {
    // Every group this torrent shares a file with becomes one, with it.
    const joinedGroups = new Set(member.files.flatMap((file) => {
      const group = groupOf.get(file.id)
      return group === undefined ? [] : [group]
    }))
    const group = [member, ...[...joinedGroups].flat()]
    for (const joinedGroup of joinedGroups) groups.delete(joinedGroup)
    groups.add(group)
    for (const { files } of group) for (const file of files) groupOf.set(file.id, group)
  }
  // In the order the client lists them, whatever order they joined in.
  const order = new Map(torrentsSeen.map((member, index) => [member, index]))
  return [...groups].map((group) => group.sort((left, right) => order.get(left)! - order.get(right)!))
}

/** The copies of every file the torrents seed, one entry per set of torrents sharing files. */
const copies = (input: CopiesInput): ReadonlyArray<Copies> => {
  const torrentsSeen = seenTorrents(input)
  const copiesOfFile = copiedFiles(torrentsSeen.flatMap((member) => member.files))
  return crossSeeded(torrentsSeen).map((group) => {
    const files = new Map<string, CopiedFile>()
    for (const member of group) for (const file of member.files) files.set(file.id, copiesOfFile(file))
    return { torrents: group.map((member) => member.torrent), files: [...files.values()] }
  })
}

/** The finished torrents' files on the disk, and their copies. */
export interface OnDisk {
  /** Each torrent's files, by lowercase hash, undefined for one Quai Home can't see; a torrent missing: its files weren't read. */
  readonly files: ReadonlyMap<string, ReadonlyArray<SeededFile>>
  /** The copies of one file, told by every file seen. */
  readonly copiesOf: (file: DiskFile) => CopiedFile
  /** The copies of every file the torrents seed, one entry per set of torrents sharing files. */
  readonly copies: () => ReadonlyArray<Copies>
}

/** What the torrents' files, as the disk shows them, say of their copies. */
export const onDiskOf = (input: CopiesInput): OnDisk => ({
  files: input.files,
  copiesOf: copiedFiles([...input.files.values()].flat().filter((file) => file !== undefined)),
  copies: () => copies(input)
})

/** No torrent's files: the disk wasn't asked. */
export const nothingOnDisk: OnDisk = onDiskOf({ torrents: [], files: new Map() })

/** Whether torrents hold the last copies of these files: none is in the library, nor anywhere else. */
export const onlyTorrents = (set: Copies) => set.files.every((file) => file.elsewhere === 0)
