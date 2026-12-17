!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mp4\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.webm\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mov\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mkv\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpg\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.jpeg\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.png\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.webp\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.gif\shell\MediaShareCommsSend"
  DeleteRegKey HKCU "Software\Classes\AppUserModelId\com.danrejk.mediasharecomms"
!macroend
