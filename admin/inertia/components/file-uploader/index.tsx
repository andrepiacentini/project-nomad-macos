import { forwardRef, useEffect, useImperativeHandle, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Uppy from '@uppy/core'
import '@uppy/core/css/style.min.css'
import '@uppy/dashboard/css/style.min.css'
import { useUppyEvent } from '@uppy/react'
import Dashboard from '@uppy/react/dashboard'
import classNames from 'classnames'
import './index.css' // Custom styles for the uploader

interface FileUploaderProps {
  minFiles?: number // minimum number of files required
  maxFiles?: number
  maxFileSize?: number // in bytes, e.g., 10485760 for 10MB
  fileTypes?: string[] // e.g., ['image/*', 'application/pdf']
  disabled?: boolean
  onUpload: (files: FileList) => void
  className?: string
}

export interface FileUploaderRef {
  clear: () => void
}

/**
 * A drag-and-drop (or click) file upload area with customizations for
 * multiple and maximum numbers of files.
 */
const FileUploader = forwardRef<FileUploaderRef, FileUploaderProps>((props, ref) => {
  const {
    minFiles = 0,
    maxFiles = 1,
    maxFileSize = 10485760, // default to 10MB
    fileTypes,
    disabled = false,
    onUpload,
    className,
  } = props

  const { t, i18n } = useTranslation('ui')

  // Uppy uses its own %{name} placeholders, which pass through i18next untouched
  const coreLocale = useMemo(
    () => ({
      strings: {
        youCanOnlyUploadX: {
          0: t('fileUploader.youCanOnlyUploadXOne'),
          1: t('fileUploader.youCanOnlyUploadXOther'),
        },
        youHaveToAtLeastSelectX: {
          0: t('fileUploader.youHaveToAtLeastSelectXOne'),
          1: t('fileUploader.youHaveToAtLeastSelectXOther'),
        },
        exceedsSize: t('fileUploader.exceedsSize'),
        youCanOnlyUploadFileTypes: t('fileUploader.youCanOnlyUploadFileTypes'),
        noMoreFilesAllowed: t('fileUploader.noMoreFilesAllowed'),
        noDuplicates: t('fileUploader.noDuplicates'),
      },
      pluralize: (n: number) => (n === 1 ? 0 : 1),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, i18n.language]
  )

  const dashboardLocale = useMemo(
    () => ({
      strings: {
        dashboardTitle: t('fileUploader.dashboardTitle'),
        dropPasteFiles: t('fileUploader.dropPasteFiles'),
        browseFiles: t('fileUploader.browseFiles'),
        dropHint: t('fileUploader.dropHint'),
        myDevice: t('fileUploader.myDevice'),
        addMore: t('fileUploader.addMore'),
        addMoreFiles: t('fileUploader.addMoreFiles'),
        addingMoreFiles: t('fileUploader.addingMoreFiles'),
        removeFile: t('fileUploader.removeFile'),
        back: t('fileUploader.back'),
        cancel: t('fileUploader.cancel'),
        done: t('fileUploader.done'),
        save: t('fileUploader.save'),
        xFilesSelected: {
          0: t('fileUploader.xFilesSelectedOne'),
          1: t('fileUploader.xFilesSelectedOther'),
        },
      },
      pluralize: (n: number) => (n === 1 ? 0 : 1),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, i18n.language]
  )

  const [uppy] = useState(() => {
    const uppy = new Uppy({
      debug: true,
      locale: coreLocale,
      restrictions: {
        maxFileSize: maxFileSize,
        minNumberOfFiles: minFiles,
        maxNumberOfFiles: maxFiles,
        allowedFileTypes: fileTypes || undefined,
      },
    })
    return uppy
  })

  // Follow interface language changes
  useEffect(() => {
    uppy.setOptions({ locale: coreLocale })
  }, [uppy, coreLocale])

  useImperativeHandle(ref, () => ({
    clear: () => {
      uppy.clear()
    },
  }))

  useUppyEvent(uppy, 'state-update', (_, newState) => {
    const stateFiles = Object.values(newState.files)

    const dataTransfer = new DataTransfer()
    stateFiles.forEach((file) => {
      if (file.data) {
        if (file.data instanceof File) {
          dataTransfer.items.add(file.data)
        } else if (file.data instanceof Blob) {
          const newFile = new File(
            [file.data],
            file.name || `${crypto.randomUUID()}.${file.extension}`,
            {
              type: file.type,
              lastModified: new Date().getTime(),
            }
          )
          dataTransfer.items.add(newFile)
        }
      }
    })

    const fileList = dataTransfer.files
    onUpload(fileList) // Always send new file list even if empty
  })

  return (
    <Dashboard
      uppy={uppy}
      width={'100%'}
      height={'250px'}
      hideUploadButton
      disabled={disabled}
      locale={dashboardLocale}
      className={classNames(className)}
    />
  )
})

FileUploader.displayName = 'FileUploader'

export default FileUploader
