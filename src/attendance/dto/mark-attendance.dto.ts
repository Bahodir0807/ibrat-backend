import { IsDateString, IsIn, IsMongoId, IsOptional } from 'class-validator';

export class MarkAttendanceDto {
  @IsMongoId()
  userId: string;

  @IsMongoId()
  groupId: string;

  @IsOptional()
  @IsMongoId()
  scheduleId?: string;

  @IsDateString()
  date: string;

  @IsIn(['PRESENT', 'ABSENT', 'TRIAL'])
  status: 'PRESENT' | 'ABSENT' | 'TRIAL';
}
