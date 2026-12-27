attachArm()
for (const [id, destination] of [
  ["C01", "A"],  ["C02", "B"],  ["C03", "C"],
  ["C01", "S1"], ["C02", "S2"], ["C03", "S3"]
]) {
  const item = findCargo().find(box => box.id === id)
  if (!item) throw Error("找不到货箱 " + id)
  loadCargo(item)
  unloadCargo(destination)
}
detachArm()
home()
