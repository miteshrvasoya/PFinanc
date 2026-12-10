import { Request, Response, NextFunction } from 'express';
import { HouseholdsService } from './households.service.js';
import { getHouseholdId, getParam } from '../../utils/request.js';

export class HouseholdsController {
  static async getHousehold(req: Request, res: Response, next: NextFunction) {
    try {
      const householdId = getHouseholdId(req);
      const result = await HouseholdsService.getHousehold(householdId, req.user!.id);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async updateHousehold(req: Request, res: Response, next: NextFunction) {
    try {
      const householdId = getHouseholdId(req);
      const result = await HouseholdsService.updateHousehold(householdId, req.user!.id, req.body);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async addMember(req: Request, res: Response, next: NextFunction) {
    try {
      const householdId = getHouseholdId(req);
      const result = await HouseholdsService.addMember(householdId, req.user!.id, req.body);
      res.status(201).json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async updateMemberRole(req: Request, res: Response, next: NextFunction) {
    try {
      const householdId = getHouseholdId(req);
      const memberId = getParam(req, 'memberId');
      const result = await HouseholdsService.updateMemberRole(householdId, req.user!.id, memberId, req.body.role);
      res.json({ success: true, data: result });
    } catch (error) {
      next(error);
    }
  }

  static async updateMember(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await HouseholdsService.updateMember(getHouseholdId(req), req.user!.id, req.householdMembership!.role, getParam(req, 'memberId'), req.body);
      res.json({ success: true, data: result });
    } catch (error) { next(error); }
  }

  static async removeMember(req: Request, res: Response, next: NextFunction) {
    try {
      res.json({ success: true, data: await HouseholdsService.removeMember(getHouseholdId(req), req.user!.id, req.householdMembership!.role, getParam(req, 'memberId')) });
    } catch (error) { next(error); }
  }

  static async leave(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await HouseholdsService.leave(getHouseholdId(req), req.user!.id) }); } catch (error) { next(error); }
  }

  static async transferOwnership(req: Request, res: Response, next: NextFunction) {
    try { res.json({ success: true, data: await HouseholdsService.transferOwnership(getHouseholdId(req), req.user!.id, req.body.member_id) }); } catch (error) { next(error); }
  }
}
