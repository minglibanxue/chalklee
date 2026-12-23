import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { availableExportPath, studentExportName } from "./pdfExport";

/** Stage complete files next to their destination. Exclusive copies also protect an
 * original created after the name was suggested or selected in the save dialog. */
export async function saveWsdExport(destination: string, bytes: Uint8Array, student?: Uint8Array) {
  const directory = await realpath(path.dirname(destination));
  if (directory.toLowerCase().split(path.sep).includes(".chalklee")) throw new Error("不能导出到应用内部文件夹，请选择其他位置。");
  const save = async (name: string, data: Uint8Array) => {
    const temporary = path.join(directory, `.${randomUUID()}.next`);
    try {
      await writeFile(temporary, data, { flag: "wx" });
      for (let i = 0; i < 10; i++) {
        const target = await availableExportPath(directory, name, "wsd");
        try {
          await copyFile(temporary, target, constants.COPYFILE_EXCL);
          return target;
        } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
      }
      throw new Error("重名文件过多，请换一个文件名。");
    } finally { await unlink(temporary).catch(() => undefined); }
  };
  const filePath = await save(path.basename(destination), bytes);
  let studentPath: string | undefined;
  if (student) {
    try { studentPath = await save(studentExportName(filePath), student); }
    catch (error) { throw new Error(`教师版已保存到“${filePath}”，学生版保存失败，请单独导出学生版。`, { cause: error }); }
  }
  return { canceled: false, filePath, byteLength: bytes.byteLength, studentPath } as const;
}
