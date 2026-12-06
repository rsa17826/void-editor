// Matching rules of VS Code icon themes: file names, then extensions (longest first), then the default file icon.
export interface IconTheme {
  iconDefinitions: Record<string, { iconPath?: string; fontCharacter?: string }>
  file?: string
  fileNames?: Record<string, string>
  fileExtensions?: Record<string, string>
}

export function pickIconId(theme: IconTheme, fileName: string): string | undefined {
  const name = fileName.toLowerCase()
  const byName = theme.fileNames?.[name]
  if (byName) return byName
  for (let i = name.indexOf("."); i !== -1; i = name.indexOf(".", i + 1)) {
    const byExt = theme.fileExtensions?.[name.slice(i + 1)]
    if (byExt) return byExt
  }
  return theme.file
}
