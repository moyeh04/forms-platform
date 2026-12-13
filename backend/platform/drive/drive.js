/** Google Drive port wrapping Apps Script's DriveApp service. */

var Drive = (function () {
  /**
   * Opens a Drive file by its id.
   *
   * @param {string} id The file id.
   * @return {!DriveApp.File} The Drive file.
   */
  function getFileById(id) {
    return DriveApp.getFileById(id);
  }

  /**
   * Opens a Drive folder by its id.
   *
   * @param {string} id The folder id.
   * @return {!DriveApp.Folder} The Drive folder.
   */
  function getFolderById(id) {
    return DriveApp.getFolderById(id);
  }

  /**
   * Creates a Drive folder in the owner's Drive root.
   *
   * @param {string} name The folder name.
   * @return {!DriveApp.Folder} The created folder.
   */
  function createFolder(name) {
    return DriveApp.createFolder(name);
  }

  /**
   * Moves a Drive file into a destination folder.
   *
   * @param {string} fileId The file id.
   * @param {!DriveApp.Folder} folder The destination folder.
   * @return {!DriveApp.File} The moved file.
   */
  function moveFileTo(fileId, folder) {
    return DriveApp.getFileById(fileId).moveTo(folder);
  }

  /**
   * Moves a Drive file to the trash.
   *
   * @param {string} fileId The file id.
   * @return {!DriveApp.File} The trashed file.
   */
  function trashFile(fileId) {
    return DriveApp.getFileById(fileId).setTrashed(true);
  }

  return { getFileById, getFolderById, createFolder, moveFileTo, trashFile };
})();
