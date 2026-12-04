// Thought Translator & Sidebar Studio user-facing message catalog (L0 pure CJS, 0 CJK)
'use strict';

const { createMessageResolver } = require('./service-locale.cjs');

const TRANSLATOR_MESSAGES = Object.freeze({
  en: {
    defaultProfileName: 'OpenAI-Compatible Primary',
    profileFallbackName: 'Profile {n}',
    missingModel: 'Please select or enter a Model ID first',
    missingApiKey: 'Please enter an API Key first (optional for local Ollama / LM Studio / vLLM)',
    testPrompt: 'Reply with only "OK".',
    invalidJson: 'Response is not valid JSON',
    emptyReplyLength: 'Model reached the output token limit without returning reply text',
    emptyReply: 'Model returned no reply content',
  },
  vi: {
    defaultProfileName: "Hồ sơ chính tương thích OpenAI",
    profileFallbackName: "Hồ sơ {n}",
    missingModel: "Hãy chọn hoặc nhập Model ID trước",
    missingApiKey: "Hãy nhập API Key trước (tùy chọn với Ollama / LM Studio / vLLM cục bộ)",
    testPrompt: "Chỉ trả lời \"OK\".",
    invalidJson: "Phản hồi không phải JSON hợp lệ",
    emptyReplyLength: "Model đã đạt giới hạn token đầu ra mà không trả về nội dung phản hồi",
    emptyReply: "Model không trả về nội dung phản hồi",
  },
});

const SIDEBAR_MESSAGES = Object.freeze({
  en: {
    folderNameType: 'Folder name must be a string',
    folderNameEmpty: 'Folder name cannot be empty',
    folderNameTooLong: 'Folder name cannot exceed {max} characters',
    folderNameInvalidPath: 'Folder name contains invalid path characters',
    folderNameEdgeDot: 'Folder name cannot start or end with a dot',
    folderNameInvalidChars: 'Folder name contains unsupported special characters',
    folderNameReserved: 'Folder name is a reserved system name',
    sandboxRootSymlink: 'Refusing to create a sandbox inside a symbolic link root',
    sandboxRootInitFailed: 'Failed to initialize Spark sandbox root directory',
    targetPathOutOfBounds: 'Target path is outside allowed bounds and was blocked',
    refuseSymlinkTarget: 'Refusing to operate on a symbolic link target',
    targetRealPathOutOfBounds: 'Resolved target path escapes the sandbox root and was blocked',
    sameNameFileExists: 'A file with the same name already exists and is not a directory',
    createdDirOutOfBounds: 'Created directory escaped the sandbox root and was rolled back',
    createSandboxDirFailed: 'Failed to create sandbox directory',
    serviceDisposed: 'SidebarStudioService has been disposed',
    unknownAction: 'Unknown sidebar-studio action: {action}',
    pickWorkspaceTitle: 'Select Workspace Folder',
    pickFolderFailed: 'Failed to open folder picker: {detail}',
    invalidDirPath: 'Invalid directory path',
    notValidDirectory: 'Target path is not a valid directory',
    dirNotFoundOrInaccessible: 'Target directory does not exist or is inaccessible',
    openDirFailed: 'Failed to open directory: {detail}',
  },
  vi: {
    folderNameType: "Tên thư mục phải là chuỗi ký tự",
    folderNameEmpty: "Tên thư mục không được để trống",
    folderNameTooLong: "Tên thư mục không được vượt quá {max} ký tự",
    folderNameInvalidPath: "Tên thư mục chứa ký tự đường dẫn không hợp lệ",
    folderNameEdgeDot: "Tên thư mục không được bắt đầu hoặc kết thúc bằng dấu chấm",
    folderNameInvalidChars: "Tên thư mục chứa ký tự đặc biệt không được hỗ trợ",
    folderNameReserved: "Tên thư mục là tên dành riêng của hệ thống",
    sandboxRootSymlink: "Từ chối tạo sandbox bên trong thư mục gốc là liên kết tượng trưng",
    sandboxRootInitFailed: "Không thể khởi tạo thư mục gốc sandbox Spark",
    targetPathOutOfBounds: "Đường dẫn đích nằm ngoài phạm vi cho phép và đã bị chặn",
    refuseSymlinkTarget: "Từ chối thao tác trên đích là liên kết tượng trưng",
    targetRealPathOutOfBounds: "Đường dẫn thực của đích vượt ra ngoài thư mục gốc sandbox và đã bị chặn",
    sameNameFileExists: "Đã tồn tại tệp cùng tên và không phải là thư mục",
    createdDirOutOfBounds: "Thư mục vừa tạo vượt ra ngoài thư mục gốc sandbox và đã được hoàn tác",
    createSandboxDirFailed: "Không thể tạo thư mục sandbox",
    serviceDisposed: "SidebarStudioService đã được giải phóng",
    unknownAction: "Thao tác sidebar-studio không xác định: {action}",
    pickWorkspaceTitle: "Chọn thư mục Workspace",
    pickFolderFailed: "Không thể mở trình chọn thư mục: {detail}",
    invalidDirPath: "Đường dẫn thư mục không hợp lệ",
    notValidDirectory: "Đường dẫn đích không phải là thư mục hợp lệ",
    dirNotFoundOrInaccessible: "Thư mục đích không tồn tại hoặc không thể truy cập",
    openDirFailed: "Không thể mở thư mục: {detail}",
  },
});

const getTranslatorMessage = createMessageResolver(TRANSLATOR_MESSAGES);
const getSidebarMessage = createMessageResolver(SIDEBAR_MESSAGES);

module.exports = {
  TRANSLATOR_MESSAGES,
  SIDEBAR_MESSAGES,
  getTranslatorMessage,
  getSidebarMessage,
};
